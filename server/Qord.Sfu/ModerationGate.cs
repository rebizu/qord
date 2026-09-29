namespace Qord.Sfu;

using Qord.Sfu.Storage;

/// <summary>The account-level moderator role decision (moderation-core_
/// 20260929): moderation verbs pass for owner/admin/<see cref="UserRoles.
/// Moderator"/> accounts, or for a member holding a per-room room_roles
/// 'admin' (the effective room role folds up). A per-room 'moderator' does
/// NOT grant moderation verbs — only the account role does. Admin-only
/// verbs (INVITE_MINT, SETTINGS_SET, ...) keep <see cref="UserRoles.
/// IsAdmin"/> and never accept the moderator role. The TS client mirrors
/// this matrix node-tested (@qord/protocol).</summary>
public static class ModerationGate
{
    /// <summary>True when the effective room role admits moderation verbs:
    /// a moderation-admin account, or a room_roles admin. Bots NEVER
    /// moderate — not even with a room_roles admin row (voice-only
    /// citizens, bot-api precedent); anonymous sessions carry no account
    /// and are checked before this gate is consulted.</summary>
    public static bool CanModerate(string accountRole, string effectiveRoomRole) =>
        accountRole != UserRoles.Bot
        && (UserRoles.IsModerationAdmin(accountRole) || effectiveRoomRole == RoomAccess.Admin);
}
