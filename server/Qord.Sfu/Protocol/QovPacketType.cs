namespace Qord.Sfu.Protocol;

/// <summary>QOVP packet_type values (qov-streaming-spec §3) — the C# mirror
/// of QovPacketType in packages/qov/src/qov-streaming.ts.</summary>
public enum QovPacketType : byte
{
    Video = 0x00,
    Audio = 0x01,
    Fec = 0x02,
    AudioBatch = 0x03,
    KeepAlive = 0xF0,
}
