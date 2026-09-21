using System.Buffers.Binary;
using System.Text;

namespace Qord.Sfu.Protocol;

/// <summary>
/// The 20-byte QOVP v2 packet header (qov-streaming-spec §3), big-endian.
/// The SFU reads exactly this much and never touches the payload.
/// </summary>
public readonly struct QovpHeader
{
    public const int Size = 20;
    public const byte Version2 = 0x02;

    /// <summary>packet_type 0x00 video, 0x01 audio, 0x02 FEC, 0x03 audio batch, 0xF0 keep-alive.</summary>
    public byte PacketType { get; init; }
    public byte Version { get; init; }
    public uint Seq { get; init; }
    public uint FrameId { get; init; }
    public ushort FragmentId { get; init; }
    public ushort FragmentCount { get; init; }
    public ushort PayloadSize { get; init; }

    public static bool TryRead(ReadOnlySpan<byte> source, out QovpHeader header)
    {
        header = default;
        if (source.Length < Size)
            return false;
        // magic "QOVP"
        if (source[0] != (byte)'Q' || source[1] != (byte)'O' ||
            source[2] != (byte)'V' || source[3] != (byte)'P')
            return false;
        if (source[4] != Version2)
            return false;

        header = new QovpHeader
        {
            PacketType = source[5],
            Version = source[4],
            Seq = BinaryPrimitives.ReadUInt32BigEndian(source[6..]),
            FrameId = BinaryPrimitives.ReadUInt32BigEndian(source[10..]),
            FragmentId = BinaryPrimitives.ReadUInt16BigEndian(source[14..]),
            FragmentCount = BinaryPrimitives.ReadUInt16BigEndian(source[16..]),
            PayloadSize = BinaryPrimitives.ReadUInt16BigEndian(source[18..]),
        };
        return true;
    }

    public void Write(Span<byte> dst)
    {
        if (dst.Length < Size)
            throw new ArgumentException("destination shorter than QOVP header", nameof(dst));
        dst[0] = (byte)'Q';
        dst[1] = (byte)'O';
        dst[2] = (byte)'V';
        dst[3] = (byte)'P';
        dst[4] = Version2;
        dst[5] = PacketType;
        BinaryPrimitives.WriteUInt32BigEndian(dst[6..], Seq);
        BinaryPrimitives.WriteUInt32BigEndian(dst[10..], FrameId);
        BinaryPrimitives.WriteUInt16BigEndian(dst[14..], FragmentId);
        BinaryPrimitives.WriteUInt16BigEndian(dst[16..], FragmentCount);
        BinaryPrimitives.WriteUInt16BigEndian(dst[18..], PayloadSize);
    }
}

/// <summary>
/// A successfully parsed envelope: [u8 sid][u8 mediaType][QOVP header + payload].
/// <see cref="Payload"/> is the untouched tail of the source buffer.
/// </summary>
public readonly struct MediaEnvelopeRead
{
    public byte Sid { get; init; }
    public byte MediaType { get; init; }
    public QovpHeader Header { get; init; }

    /// <summary>Opaque QOVP payload bytes — copied, never parsed (handoff §2).</summary>
    public ReadOnlyMemory<byte> Payload { get; init; }
}

/// <summary>
/// Binary media framing for the SFU WebSocket carrier: a two-byte routing
/// prefix, then the QOVP packet exactly as the publisher sent it.
/// </summary>
public static class MediaEnvelope
{
    public const int PrefixBytes = 2;

    public static byte[] Write(byte sid, byte mediaType, ReadOnlySpan<byte> qovpPacket)
    {
        if (qovpPacket.Length < QovpHeader.Size)
            throw new ArgumentException("QOVP packet shorter than its header", nameof(qovpPacket));

        var envelope = new byte[PrefixBytes + qovpPacket.Length];
        envelope[0] = sid;
        envelope[1] = mediaType;
        qovpPacket.CopyTo(envelope.AsSpan(PrefixBytes));
        return envelope;
    }

    public static bool TryRead(ReadOnlySpan<byte> source, out MediaEnvelopeRead read)
    {
        read = default;
        if (source.Length < PrefixBytes + QovpHeader.Size)
            return false;

        if (!QovpHeader.TryRead(source[PrefixBytes..], out var header))
            return false;
        if (source.Length < PrefixBytes + QovpHeader.Size + header.PayloadSize)
            return false;

        read = new MediaEnvelopeRead
        {
            Sid = source[0],
            MediaType = source[1],
            Header = header,
            Payload = source[(PrefixBytes + QovpHeader.Size)..].ToArray(),
        };
        return true;
    }
}
