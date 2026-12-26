import { formatDate } from '@ew/ui/components';

/** "10:41", "Yesterday", or the date: how the product says when. */
export function when(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const day = (x: Date) => x.toISOString().slice(0, 10);
  const yesterday = new Date(now.getTime() - 86_400_000);
  if (day(d) === day(now)) return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  if (day(d) === day(yesterday)) return 'Yesterday';
  return formatDate(day(d));
}

/** Staff actions as a verb: "{who} {verb} {target}". */
export const VERBS: Record<string, string> = {
  'staff.createFirstOwner': 'made the first owner',
  'staff.invite': 'invited',
  'staff.acceptInvite': 'set up their account',
  'staff.signIn': 'signed in',
  'staff.setRoles': 'changed the roles of',
  'staff.suspend': 'suspended',
  'staff.restore': 'restored',
  'staff.resetTwoFactor': 'reset two-factor for',
  'client.note': 'added a note on',
  'client.suspend': 'suspended',
  'client.restore': 'restored',
  'support.request': 'asked for support access to',
  'support.read': 'looked inside',
  'module.approve': 'approved',
  'module.reject': 'rejected',
  'module.pull': 'pulled',
  'module.feature': 'featured',
  'module.unfeature': 'stopped featuring',
  'publisher.invite': 'invited publisher',
  'publisher.endorse': 'vouched for',
  'publisher.unverify': 'took verification from',
  'publisher.suspend': 'suspended',
  'publisher.restore': 'restored',
  'publisher.revokeKey': 'revoked a key of',
  'client.transferOwnership': 'changed the owners of',
  'workspace.delete': 'deleted, as its owners asked,',
  'account.endSessions': 'signed out everywhere',
  'account.sendPasswordReset': 'sent a password reset link to',
  'account.resetTwoFactor': 'reset two-factor for',
  'account.lock': 'locked the account of',
  'account.unlock': 'unlocked the account of',
  'switch.on': 'turned on',
  'switch.off': 'turned off',
  'switch.workspaceOff': 'turned a feature off for',
  'switch.workspaceOn': 'turned a feature on for',
  'switch.workspaceDefault': 'set a feature back to the platform default for',
  'announcement.create': 'announced',
  'announcement.end': 'ended the notice',
  'connector.draft': 'saved a connector draft of',
  'connector.deleteDraft': 'deleted a connector draft of',
  'connector.test': 'tested connector',
  'connector.publish': 'published connector',
  'connector.approve': 'approved connector',
  'connector.reject': 'rejected connector',
  'connector.pull': 'pulled connector',
  'connector.feature': 'featured connector',
  'connector.unfeature': 'stopped featuring connector',
  'connector.oauthApp': 'set the sign-in app of connector',
  'connector.removeOauthApp': 'removed the sign-in app of connector',
};

/** What a log entry is about, in a word. */
export function about(targetType: string, action: string): string {
  if (action === 'support.read') return 'under access';
  return (
    {
      workspace: 'workspace',
      module: 'module',
      publisher: 'publisher',
      staff: 'staff',
      account: 'customer',
      switch: 'platform',
      announcement: 'notice',
      connector: 'connector',
    }[targetType] ?? targetType
  );
}

/** A module key as people read it: "acme-notes" becomes "Acme notes". */
export function moduleName(key: string): string {
  const s = key.replace(/[-_]/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}
