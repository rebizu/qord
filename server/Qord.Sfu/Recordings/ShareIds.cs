using System.Security.Cryptography;

namespace Qord.Sfu.Recordings;

/// <summary>Public share-id minting shared by clips (vod-completion_20260923)
/// and edit shares (editor-share-mix_20261001): 8-char Crockford base32 —
/// no I/L/O/U, so a link stays readable when transcribed — 40 crypto bits,
/// UNIQUE in the store; a collision surfaces as StorageConflictException and
/// the caller remints.</summary>
public static class ShareIds
{
    internal const string Alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

    public static string NewId()
    {
        var bytes = RandomNumberGenerator.GetBytes(8); // 40 bits ≥ 8 × 5 bits
        return new string(bytes.Select(b => Alphabet[b & 0x1F]).ToArray());
    }
}
