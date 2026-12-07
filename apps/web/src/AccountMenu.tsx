import { HardDrive, LogOut, Package } from 'lucide-react';
import { Menu, MenuItem } from './Menu.tsx';
import { useSession } from './session.ts';

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters = parts.length > 1 ? [parts[0], parts.at(-1)] : [parts[0] ?? '?'];
  return letters
    .map((p) => p?.[0] ?? '')
    .join('')
    .toUpperCase();
}

/** The account's own things: who is signed in, export, this device, sign out. */
export function AccountMenu({
  onExport,
  onStorage,
  onSignOut,
}: {
  onExport: () => void;
  onStorage: () => void;
  onSignOut: () => void;
}) {
  const { user } = useSession();
  return (
    <Menu
      label="Account"
      className="account-menu"
      buttonClassName="avatar"
      button={<span aria-hidden="true">{initials(user.display_name || user.email)}</span>}
    >
      {(close) => (
        <>
          <div className="menu-head">
            <strong>{user.display_name}</strong>
            <span className="muted">{user.email}</span>
          </div>
          <MenuItem
            icon={<Package size={16} />}
            hint="Your writing and highlights, as files"
            onSelect={() => {
              close();
              onExport();
            }}
          >
            Export everything…
          </MenuItem>
          <MenuItem
            icon={<HardDrive size={16} />}
            hint="What this device can do offline"
            onSelect={() => {
              close();
              onStorage();
            }}
          >
            Storage &amp; offline
          </MenuItem>
          <hr />
          <MenuItem
            icon={<LogOut size={16} />}
            onSelect={() => {
              close();
              onSignOut();
            }}
          >
            Sign out
          </MenuItem>
        </>
      )}
    </Menu>
  );
}
