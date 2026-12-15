// Only call after Supabase Auth has verified the token and returned this user.
// The decoded claim must never be trusted without that verification.
export async function currentPhoneSession(admin: { rpc: (name: string, args: Record<string, string>) => PromiseLike<{ data: unknown; error: unknown }> }, token: string, userId: string): Promise<boolean> {
  try {
    const segment = token.split('.')[1];
    if (!segment) return false;
    const base64 = segment.replace(/-/g, '+').replace(/_/g, '/');
    const claims = JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='))) as { session_id?: unknown };
    if (typeof claims.session_id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(claims.session_id)) return false;
    const { data, error } = await admin.rpc('phone_session_is_current', { p_user_id: userId, p_session_id: claims.session_id });
    return !error && data === true;
  } catch { return false; }
}
