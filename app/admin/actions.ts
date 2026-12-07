'use server';
import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import type { Role } from '@/lib/types';

type Result = { ok: boolean; message: string };

async function assertAdmin() {
  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Your session has ended. Sign in again.');
  const { data } = await supabase.from('profiles').select('role, active').eq('id', user.id).single();
  if (!data || data.role !== 'admin' || !data.active) throw new Error('Only admins can manage members.');
  return user.id;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function inviteMember(input: { email: string; fullName: string; role: Role; password?: string }): Promise<Result> {
  try {
    await assertAdmin();
    const email = input.email.trim().toLowerCase();
    const fullName = input.fullName.trim();
    const role: Role =
      input.role === 'admin'
        ? 'admin'
        : input.role === 'super_admin'
        ? 'super_admin'
        : input.role === 'manager'
        ? 'manager'
        : 'member';
    const dbRole: 'admin' | 'member' = role === 'admin' ? 'admin' : 'member';
    const password = input.password?.trim();

    if (!EMAIL_RE.test(email)) return { ok: false, message: 'Enter a valid email address.' };
    if (!fullName) return { ok: false, message: 'Enter the member\u2019s full name.' };
    if (password && password.length < 8) return { ok: false, message: 'Password must be at least 8 characters.' };

    const admin = createAdminClient();

    // Check if user already exists in profiles
    const { data: existingProfile } = await admin.from('profiles').select('id').eq('email', email).maybeSingle();

    if (existingProfile) {
      const { data: existingAuth } = await admin.auth.admin.getUserById(existingProfile.id).catch(() => ({ data: { user: null } }));
      const existingMeta = existingAuth?.user?.user_metadata || {};
      const { error: authErr } = await admin.auth.admin.updateUserById(existingProfile.id, {
        ...(password ? { password } : {}),
        user_metadata: { ...existingMeta, full_name: fullName, app_role: role }
      });
      if (authErr) return { ok: false, message: authErr.message };

      const { error: profileErr } = await admin.from('profiles').update({ full_name: fullName, role: dbRole, active: true }).eq('id', existingProfile.id);
      if (profileErr) return { ok: false, message: profileErr.message };
      revalidatePath('/admin');
      return { ok: true, message: `Member account updated for ${email}` };
    }

    // Create new user directly in Supabase Auth if password provided
    if (password) {
      const { data: newUser, error: createErr } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { full_name: fullName, app_role: role }
      });
      if (createErr) return { ok: false, message: createErr.message };
      if (newUser?.user) {
        await admin.from('profiles').upsert({
          id: newUser.user.id,
          email,
          full_name: fullName,
          role: dbRole,
          active: true
        });
      }
      revalidatePath('/admin');
      return { ok: true, message: `Member created for ${email}! They can now sign in immediately with password.` };
    }

    let site = process.env.NEXT_PUBLIC_SITE_URL;
    if (!site || site.includes('localhost')) {
      site = 'https://sales-hazel-ten.vercel.app';
    }
    const { data, error } = await admin.auth.admin.inviteUserByEmail(email, {
      data: { full_name: fullName, app_role: role },
      redirectTo: `${site}/account/set-password`
    });
    if (error) {
      if (/already been registered|already exists/i.test(error.message)) {
        const { error: resendErr } = await admin.auth.resetPasswordForEmail(email, {
          redirectTo: `${site}/account/set-password`
        });
        if (resendErr) return { ok: false, message: resendErr.message };
        return { ok: true, message: `Fresh invitation email sent to ${email}` };
      }
      return { ok: false, message: error.message };
    }
    if (data.user) {
      await admin.from('profiles').update({ full_name: fullName, role: dbRole }).eq('id', data.user.id);
    }
    revalidatePath('/admin');
    return { ok: true, message: `Invite sent to ${email}` };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

export async function resendMemberInvite(email: string): Promise<Result> {
  try {
    await assertAdmin();
    const cleanEmail = email.trim().toLowerCase();
    const admin = createAdminClient();
    let site = process.env.NEXT_PUBLIC_SITE_URL;
    if (!site || site.includes('localhost')) {
      site = 'https://sales-hazel-ten.vercel.app';
    }

    const { error } = await admin.auth.resetPasswordForEmail(cleanEmail, {
      redirectTo: `${site}/account/set-password`
    });

    if (error) return { ok: false, message: error.message };
    return { ok: true, message: `Fresh invitation email sent to ${cleanEmail}` };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

export async function updateMember(id: string, patch: { role?: Role; active?: boolean; full_name?: string }): Promise<Result> {
  try {
    const me = await assertAdmin();
    if (id === me && (patch.role === 'member' || patch.role === 'manager' || patch.role === 'super_admin' || patch.active === false)) {
      return { ok: false, message: 'You cannot remove your own admin access. Ask another admin.' };
    }
    const cleanDb: { role?: 'admin' | 'member'; active?: boolean; full_name?: string } = {};
    const targetAppRole: Role | undefined = patch.role
      ? (patch.role === 'admin'
          ? 'admin'
          : patch.role === 'super_admin'
          ? 'super_admin'
          : patch.role === 'manager'
          ? 'manager'
          : 'member')
      : undefined;
    if (targetAppRole) cleanDb.role = targetAppRole === 'admin' ? 'admin' : 'member';
    if (typeof patch.active === 'boolean') cleanDb.active = patch.active;
    if (typeof patch.full_name === 'string' && patch.full_name.trim()) cleanDb.full_name = patch.full_name.trim();

    const admin = createAdminClient();
    const { error } = await admin.from('profiles').update(cleanDb).eq('id', id);
    if (error) return { ok: false, message: error.message };

    if (targetAppRole || typeof cleanDb.active === 'boolean') {
      const { data: userData } = await admin.auth.admin.getUserById(id).catch(() => ({ data: { user: null } }));
      const existingMeta = userData?.user?.user_metadata || {};
      await admin.auth.admin.updateUserById(id, {
        ...(typeof cleanDb.active === 'boolean' ? { ban_duration: cleanDb.active ? 'none' : '876000h' } : {}),
        ...(targetAppRole ? { user_metadata: { ...existingMeta, app_role: targetAppRole } } : {})
      });
    }
    revalidatePath('/admin');
    revalidatePath('/sales');
    return { ok: true, message: 'Member updated' };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

export async function deleteMember(id: string): Promise<Result> {
  try {
    const me = await assertAdmin();
    if (id === me) {
      return { ok: false, message: 'You cannot delete your own admin account.' };
    }

    const admin = createAdminClient();

    // 1. Reassign leads owned by this member to the current admin
    await admin.from('leads').update({ owner_id: me }).eq('owner_id', id);

    // 2. Delete profile from 'profiles' table
    const { error: profileErr } = await admin.from('profiles').delete().eq('id', id);
    if (profileErr) return { ok: false, message: profileErr.message };

    // 3. Delete user from Supabase Auth
    const { error: authErr } = await admin.auth.admin.deleteUser(id);
    if (authErr && !authErr.message?.includes('not found')) {
      return { ok: false, message: authErr.message };
    }

    revalidatePath('/admin');
    return { ok: true, message: 'Member deleted permanently' };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

export async function updateMemberSharedAccess(
  userId: string,
  allowedMemberIds: string[],
  allowedCompanies: string[] = []
): Promise<Result> {
  try {
    await assertAdmin();
    const admin = createAdminClient();
    const { data: userData } = await admin.auth.admin.getUserById(userId);
    const existingMeta = userData?.user?.user_metadata || {};
    const { error } = await admin.auth.admin.updateUserById(userId, {
      user_metadata: {
        ...existingMeta,
        allowed_member_ids: allowedMemberIds,
        allowed_companies: allowedCompanies
      }
    });
    if (error) return { ok: false, message: error.message };
    revalidatePath('/admin');
    revalidatePath('/sales');
    return { ok: true, message: 'Shared access permissions saved successfully' };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}
