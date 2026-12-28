import { FormEvent, useState } from 'react';
import { Lock } from 'lucide-react';
import { useAuthStore } from '../store/authStore';

/** Shown in place of the app while an account still uses a temporary password. */
export default function ForcedPasswordChange() {
  const { user, changePassword, logout, isLoading } = useAuthStore();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [message, setMessage] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setMessage(null);
    if (newPassword !== confirmPassword) { setMessage('The new passwords do not match.'); return; }
    if (newPassword.length < 8) { setMessage('The new password must be at least 8 characters.'); return; }
    try {
      await changePassword(currentPassword, newPassword);
    } catch (err: any) {
      setMessage(err?.response?.data?.error || err?.response?.data?.message || 'Could not change the password. Check the temporary password and try again.');
    }
  };

  const field = 'w-full px-3 py-2 bg-[var(--bg-main)] border border-[var(--border-color)] rounded-lg text-[var(--text-primary)] text-sm';
  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--bg-main)] p-4">
      <form onSubmit={submit} className="w-full max-w-md bg-[var(--bg-card,var(--bg-main))] border border-[var(--border-color)] rounded-xl p-6 space-y-4">
        <div className="flex items-center gap-2 text-[var(--text-primary)]">
          <Lock className="w-5 h-5" />
          <h1 className="text-lg font-semibold">Choose your own password</h1>
        </div>
        <p className="text-sm text-[var(--text-secondary)]">
          {user?.fullName || user?.username}, you signed in with a temporary password. Set a new one to continue.
        </p>
        <div><label className="block text-sm mb-1 text-[var(--text-primary)]">Temporary password</label>
          <input type="password" className={field} value={currentPassword} onChange={e => setCurrentPassword(e.target.value)} autoComplete="current-password" required /></div>
        <div><label className="block text-sm mb-1 text-[var(--text-primary)]">New password</label>
          <input type="password" className={field} value={newPassword} onChange={e => setNewPassword(e.target.value)} autoComplete="new-password" minLength={8} required /></div>
        <div><label className="block text-sm mb-1 text-[var(--text-primary)]">Confirm new password</label>
          <input type="password" className={field} value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} autoComplete="new-password" minLength={8} required /></div>
        {message && <p role="alert" className="text-sm text-[var(--icon-red-text)]">{message}</p>}
        <div className="flex items-center justify-between gap-3">
          <button type="button" onClick={() => logout()} className="text-sm text-[var(--text-secondary)] underline">Sign out</button>
          <button type="submit" disabled={isLoading} className="px-4 py-2 rounded-lg bg-[var(--icon-cyan-text)] text-white text-sm font-medium disabled:opacity-60">Save password</button>
        </div>
      </form>
    </div>
  );
}
