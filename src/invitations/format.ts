export const INVITATION_PREFIX = "strims1.";
export const STUN_PREFIX = "strims2.";
export const MAX_INVITATION_LENGTH = 100_000;

export function isInvitationLink(fragment: string) {
  return (
    fragment.startsWith("#" + INVITATION_PREFIX) ||
    fragment.startsWith("#" + STUN_PREFIX)
  );
}
