using Qord.Sfu.Protocol;

namespace Qord.Sfu.Recordings;

/// <summary>
/// Reassembles QOV-S fragments into QOV file chunks, mirroring the reliable
/// -carrier subset of the client's QovStreamReceiver
/// (packages/qov/src/qov-streaming.ts): fragment payloads concatenate in
/// FragmentId order; audio-batch bodies split by [u16 BE length] entries.
/// Runs over WebSocket (TCP), so the NACK/FEC/deadline machinery has nothing
/// to do here. Chunk bytes are copied, never parsed (handoff §2) — the SFU
/// cannot see frame contents, only envelope fields.
/// </summary>
public sealed class QovChunkReassembler
{
    private sealed class PendingFrame
    {
        public byte[]?[] Fragments = [];
        public int Received;
        public bool IsBatch;
    }

    private readonly Dictionary<uint, PendingFrame> _pending = new();

    /// <summary>Frame ids currently awaiting fragments (diagnostics/tests).</summary>
    public IEnumerable<uint> Pending => _pending.Keys;

    /// <summary>Feeds one media packet's payload; returns the chunks completed
    /// by it (zero, one, or several for audio batches). Keep-alive, FEC and
    /// frame-id 0 packets are not chunk data and are ignored.</summary>
    public IReadOnlyList<byte[]> Feed(in QovpHeader header, ReadOnlyMemory<byte> payload)
    {
        var packetType = (QovPacketType)header.PacketType;
        if (packetType is QovPacketType.KeepAlive or QovPacketType.Fec)
            return [];
        if (header.FrameId == 0 || header.FragmentCount == 0)
            return [];

        if (!_pending.TryGetValue(header.FrameId, out var frame))
        {
            frame = new PendingFrame
            {
                Fragments = new byte[]?[header.FragmentCount],
                IsBatch = packetType == QovPacketType.AudioBatch,
            };
            _pending[header.FrameId] = frame;
        }
        if (header.FragmentId >= frame.Fragments.Length || frame.Fragments[header.FragmentId] is not null)
            return []; // malformed index or duplicate: keep the first copy
        frame.Fragments[header.FragmentId] = payload.ToArray();
        frame.Received++;
        if (frame.Received < frame.Fragments.Length)
            return [];

        _pending.Remove(header.FrameId);
        var total = 0;
        foreach (var fragment in frame.Fragments)
            total += fragment!.Length;
        var body = new byte[total];
        var offset = 0;
        foreach (var fragment in frame.Fragments)
        {
            fragment!.CopyTo(body, offset);
            offset += fragment.Length;
        }
        return frame.IsBatch ? SplitBatch(body) : [body];
    }

    /// <summary>Batch body framing (mirror of the receiver's splitBatch): a
    /// sequence of [u16 BE length][chunk bytes] entries; truncated trailing
    /// bytes are dropped, the entry length bounds the read.</summary>
    private static byte[][] SplitBatch(byte[] body)
    {
        var chunks = new List<byte[]>();
        var offset = 0;
        while (offset + 2 <= body.Length)
        {
            var length = (body[offset] << 8) | body[offset + 1];
            if (offset + 2 + length > body.Length)
                break;
            var chunk = new byte[length];
            Array.Copy(body, offset + 2, chunk, 0, length);
            chunks.Add(chunk);
            offset += 2 + length;
        }
        return chunks.ToArray();
    }
}
