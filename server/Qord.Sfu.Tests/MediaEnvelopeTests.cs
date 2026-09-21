using Xunit;
using Qord.Sfu.Protocol;

namespace Qord.Sfu.Tests;

// Binary envelope framing (handoff §2): media travels as
// [u8 sid][u8 mediaType][QOVP packet untouched]. The SFU reads the 20-byte
// QOVP header for routing and copies the payload verbatim — the envelope
// layer must never interpret payload bytes.
public class MediaEnvelopeTests
{
    // QOVP v2 header (qov-streaming-spec §3): magic "QOVP", version 0x02,
    // packet_type, seq u32, frame_id u32, fragment_id u16, fragment_count u16,
    // payload_size u16 — all big-endian.
    private static byte[] BuildQovpPacket(byte packetType, uint seq, uint frameId,
        ushort payloadSize, byte payloadSeed)
    {
        var packet = new byte[20 + payloadSize];
        packet[0] = (byte)'Q';
        packet[1] = (byte)'O';
        packet[2] = (byte)'V';
        packet[3] = (byte)'P';
        packet[4] = 0x02; // version
        packet[5] = packetType;

        WriteU32BigEndian(packet.AsSpan(6), seq);
        WriteU32BigEndian(packet.AsSpan(10), frameId);
        WriteU16BigEndian(packet.AsSpan(14), 0);             // fragment_id
        WriteU16BigEndian(packet.AsSpan(16), 1);             // fragment_count
        WriteU16BigEndian(packet.AsSpan(18), payloadSize);

        for (int i = 0; i < payloadSize; i++)
            packet[20 + i] = (byte)(payloadSeed + i);
        return packet;
    }

    private static void WriteU32BigEndian(Span<byte> dst, uint value)
    {
        dst[0] = (byte)(value >> 24);
        dst[1] = (byte)(value >> 16);
        dst[2] = (byte)(value >> 8);
        dst[3] = (byte)value;
    }

    private static void WriteU16BigEndian(Span<byte> dst, ushort value)
    {
        dst[0] = (byte)(value >> 8);
        dst[1] = (byte)value;
    }

    [Fact]
    public void EnvelopeRoundTripKeepsPayloadUntouched()
    {
        var packet = BuildQovpPacket(0x00, seq: 1234, frameId: 77, payloadSize: 40, payloadSeed: 0xAB);
        var envelope = MediaEnvelope.Write(sid: 3, mediaType: 0, packet);

        Assert.Equal(2 + packet.Length, envelope.Length);
        Assert.Equal(3, envelope[0]);
        Assert.Equal(0, envelope[1]);

        bool ok = MediaEnvelope.TryRead(envelope, out var read);
        Assert.True(ok);
        Assert.Equal(3, read.Sid);
        Assert.Equal(0, read.MediaType);
        Assert.Equal(0x02u, read.Header.Version);
        Assert.Equal(0x00u, read.Header.PacketType);
        Assert.Equal(1234u, read.Header.Seq);
        Assert.Equal(77u, read.Header.FrameId);
        Assert.Equal(1, read.Header.FragmentCount);
        Assert.Equal(40, read.Header.PayloadSize);

        // The payload bytes must come back exactly as they went in.
        Assert.Equal(packet.Length - 20, read.Payload.Length);
        var payloadSpan = read.Payload.Span;
        for (int i = 0; i < payloadSpan.Length; i++)
            Assert.Equal(packet[20 + i], payloadSpan[i]);
    }

    [Fact]
    public void RejectsEnvelopeShorterThanHeader()
    {
        var packet = BuildQovpPacket(0x01, 1, 1, 8, 0x01);
        var envelope = MediaEnvelope.Write(1, 1, packet);
        var truncated = envelope.AsSpan(0, 15).ToArray();

        Assert.False(MediaEnvelope.TryRead(truncated, out _));
    }

    [Fact]
    public void RejectsEnvelopeShorterThanTwoBytePrefix()
    {
        Assert.False(MediaEnvelope.TryRead(new byte[] { 1 }, out _));
        Assert.False(MediaEnvelope.TryRead(Array.Empty<byte>(), out _));
    }

    [Fact]
    public void RejectsBadQovpMagic()
    {
        var packet = BuildQovpPacket(0x00, 1, 1, 8, 0x02);
        packet[0] = (byte)'X';
        var envelope = MediaEnvelope.Write(1, 0, packet);

        Assert.False(MediaEnvelope.TryRead(envelope, out _));
    }

    [Fact]
    public void RejectsWrongQovpVersion()
    {
        var packet = BuildQovpPacket(0x00, 1, 1, 8, 0x03);
        packet[4] = 0x01; // retired v1 header
        var envelope = MediaEnvelope.Write(1, 0, packet);

        Assert.False(MediaEnvelope.TryRead(envelope, out _));
    }

    [Fact]
    public void RejectsPayloadSizeMismatch()
    {
        var packet = BuildQovpPacket(0x00, 1, 1, 8, 0x04);
        var envelope = MediaEnvelope.Write(1, 0, packet);
        // Chop payload bytes off while the header still claims 8.
        var truncated = envelope.AsSpan(0, envelope.Length - 3).ToArray();

        Assert.False(MediaEnvelope.TryRead(truncated, out _));
    }

    [Fact]
    public void HeaderParseOnlyConsumesTheTwentyByteHeader()
    {
        // The envelope reader exposes the payload as opaque bytes; it must not
        // grow its cursor into the payload or reorder anything.
        var packet = BuildQovpPacket(0x03, 99, 55, 16, 0x10);
        var envelope = MediaEnvelope.Write(7, 1, packet);

        bool ok = MediaEnvelope.TryRead(envelope, out var read);
        Assert.True(ok);
        // Envelope prefix (2) + header (20) = 22; payload runs to the end.
        Assert.Equal(envelope.Length - 22, read.Payload.Length);
    }
}
