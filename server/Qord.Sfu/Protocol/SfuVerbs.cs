namespace Qord.Sfu.Protocol;

/// <summary>SFU control verbs (handoff §2) with typed line builders.
/// Parsing shared with <see cref="ControlLine"/>.</summary>
public static class SfuVerbs
{
    public const string Join = "JOIN";
    public const string Auth = "AUTH";
    public const string Publish = "PUBLISH";
    public const string Unpublish = "UNPUBLISH";
    public const string Subscribe = "SUBSCRIBE";
    public const string Unsubscribe = "UNSUBSCRIBE";
    public const string Keyframe = "KEYFRAME";
    public const string KeyframeReq = "KEYFRAMEREQ";
    public const string Report = "REPORT";
    public const string Config = "CONFIG";
    public const string Msg = "MSG";
    public const string Token = "TOKEN";
    public const string Members = "MEMBERS";
    public const string Pubs = "PUBS";
    public const string Presence = "PRESENCE";
    public const string Speaking = "SPEAKING";
    public const string Viewers = "VIEWERS";
    public const string Bye = "BYE";
    public const string Pong = "PONG";
}

/// <summary>Media type byte of the binary envelope prefix.</summary>
public enum SfuMedia : byte
{
    Video = 0,
    Audio = 1,
}

/// <summary>Rung selection for SUBSCRIBE (v1: two rungs — native + 160×120).</summary>
public enum RungSelection
{
    Auto = 0,
    Rung1 = 1,
    Rung2 = 2,
}

/// <summary>Line builders for the SFU verb set. Kept symmetrical with the TS
/// side in packages/protocol (golden-transcript tested). Server→client event
/// lines included; free-text k=v values are URI-escaped so the line grammar
/// stays space-separated.</summary>
public static class SfuLines
{
    public static string Ok() => "OK";

    public static string Error(string reason) => $"ERR reason={Uri.EscapeDataString(reason)}";

    public static string Joined(string name) => $"JOINED name={Uri.EscapeDataString(name)}";

    public static string Left(string name) => $"LEFT name={Uri.EscapeDataString(name)}";

    public static string Join(string room, string? name = null)
        => name is null ? $"JOIN {room}" : $"JOIN {room} name={Uri.EscapeDataString(name)}";

    public static string Auth(string token) => $"AUTH {token}";

    public static string Publish(byte sid, SfuMedia media, int? rung = null, string? kind = null)
        => $"PUBLISH {sid} {MediaName(media)}{RungSuffix(rung)}{KindSuffix(kind)}";

    public static string Unpublish(byte sid) => $"UNPUBLISH {sid}";

    public static string Subscribe(byte sid, RungSelection rung = RungSelection.Auto)
        => rung == RungSelection.Auto ? $"SUBSCRIBE {sid} rung=auto" : $"SUBSCRIBE {sid} rung={(int)rung}";

    public static string Unsubscribe(byte sid) => $"UNSUBSCRIBE {sid}";

    public static string Keyframe(byte sid, uint frameId)
        => $"KEYFRAME sid={sid} frame_id={frameId}";

    public static string KeyframeReq(byte sid, string requester)
        => $"KEYFRAMEREQ sid={sid} name={Uri.EscapeDataString(requester)}";

    /// <summary>QOV file header for a rung (QOV-S §2.1 CONFIG), base64
    /// because the control channel is text-only.</summary>
    public static string Config(byte sid, string base64)
        => $"CONFIG sid={sid} data={base64}";

    /// <summary>Merged receiver report; numbers in invariant culture,
    /// loss/buf trimmed to at most two decimals.</summary>
    public static string Report(byte sid, double loss, ulong rttUs, double bufMs)
        => $"REPORT sid={sid} loss={loss.ToString("0.##", System.Globalization.CultureInfo.InvariantCulture)} rtt={rttUs} buf={bufMs.ToString("0.##", System.Globalization.CultureInfo.InvariantCulture)}";

    public static string Msg(string text) => $"MSG text={Uri.EscapeDataString(text)}";

    public static string TokenReply(string token) => $"TOKEN token={token}";

    public static string Published(string name, byte sid, SfuMedia media, int? rung, string? kind = null)
        => $"PUBLISHED name={Uri.EscapeDataString(name)} sid={sid} media={MediaName(media)}{RungSuffix(rung)}{KindSuffix(kind)}";

    public static string Unpublished(string name, byte sid, SfuMedia media, int? rung, string? kind = null)
        => $"UNPUBLISHED name={Uri.EscapeDataString(name)} sid={sid} media={MediaName(media)}{RungSuffix(rung)}{KindSuffix(kind)}";

    private static string RungSuffix(int? rung) => rung is null ? "" : $" rung={rung}";

    private static string KindSuffix(string? kind) => kind is null ? "" : $" kind={kind}";

    /// <summary>Subscriber-count change for a sid, sent to its publisher
    /// (M3: the screen tile shows 👁 N).</summary>
    public static string Viewers(byte sid, int count)
        => $"VIEWERS sid={sid} count={count}";

    /// <summary>Existing publications, "name:sid:media" entries comma-joined
    /// (name escaped; sid/media contain no separators). Backfill line.</summary>
    public static string Pubs(IEnumerable<(string Name, byte Sid, SfuMedia Media, int? Rung, string? Kind)> publications)
    {
        // Entry: name:sid:media, name:sid:media:rung (rung only for video),
        // plus :kind when the publication carries one (M3 screens).
        var entries = publications
            .Select(p => $"{Uri.EscapeDataString(p.Name)}:{p.Sid}:{SfuLines.MediaName(p.Media)}"
                + (p.Rung is null ? "" : $":{p.Rung}")
                + (p.Kind is null ? "" : $":{p.Kind}"))
            .ToList();
        // An empty list must stay grammatical: bare "PUBS" (the k=v grammar
        // rejects empty values). A non-empty list always has entries=.
        return entries.Count == 0 ? "PUBS" : $"PUBS entries={string.Join(",", entries)}";
    }

    /// <summary>All current members, escaped and comma-joined.</summary>
    public static string Members(IEnumerable<string> names)
        => $"MEMBERS names={string.Join(",", names.Select(Uri.EscapeDataString))}";

    public static string Presence(string name, bool muted, bool deafened)
        => $"PRESENCE name={Uri.EscapeDataString(name)} muted={(muted ? "true" : "false")} deafened={(deafened ? "true" : "false")}";

    public static string Speaking(string name, bool on)
        => $"SPEAKING name={Uri.EscapeDataString(name)} state={(on ? "on" : "off")}";

    public static string Bye() => "BYE";

    public static string Pong(ulong micros) => $"PONG t={micros}";

    public static string Chat(string from, long tsMs, string text)
        => $"MSG from={Uri.EscapeDataString(from)} ts={tsMs} text={Uri.EscapeDataString(text)}";

    public static string MediaName(SfuMedia media) => media switch
    {
        SfuMedia.Video => "video",
        SfuMedia.Audio => "audio",
        _ => throw new ArgumentOutOfRangeException(nameof(media), media, null),
    };
}

/// <summary>Parsed SUBSCRIBE: stream id plus rung selection (default auto).</summary>
public readonly struct SubscribeRequest
{
    public byte Sid { get; init; }
    public RungSelection Rung { get; init; }
}

/// <summary>Typed parsers for the SFU verb set. Structural rules the generic
/// layer cannot know (how many positionals a verb takes, which keys are legal)
/// live here.</summary>
public static class SfuJoin
{
    public static (string Room, string? Name) Parse(ControlLine line)
    {
        if (line.Verb != SfuVerbs.Join)
            throw new ControlLineFormatException($"not a JOIN line: '{line.Verb}'");
        if (line.Positional.Count != 1)
            throw new ControlLineFormatException("JOIN requires exactly one room name");

        string? name = null;
        if (line.Args.TryGetValue("name", out var raw))
        {
            if (raw.Length == 0)
                throw new ControlLineFormatException("JOIN name must not be empty");
            name = raw;
        }
        return (line.Positional[0], name);
    }
}

public static class SfuAuth
{
    public static string Parse(ControlLine line)
    {
        if (line.Verb != SfuVerbs.Auth)
            throw new ControlLineFormatException($"not an AUTH line: '{line.Verb}'");
        if (line.Positional.Count != 1)
            throw new ControlLineFormatException("AUTH requires exactly one token");
        return line.Positional[0];
    }
}

public static class SfuSubscribe
{
    public static SubscribeRequest Parse(ControlLine line)
    {
        if (line.Verb != SfuVerbs.Subscribe)
            throw new ControlLineFormatException($"not a SUBSCRIBE line: '{line.Verb}'");
        if (line.Positional.Count != 1)
            throw new ControlLineFormatException("SUBSCRIBE requires exactly one sid");
        if (!byte.TryParse(line.Positional[0], out var sid))
            throw new ControlLineFormatException($"SUBSCRIBE sid '{line.Positional[0]}' is not a byte");

        var rung = RungSelection.Auto;
        if (line.Args.TryGetValue("rung", out var raw))
        {
            rung = raw switch
            {
                "auto" => RungSelection.Auto,
                "1" => RungSelection.Rung1,
                "2" => RungSelection.Rung2,
                _ => throw new ControlLineFormatException($"SUBSCRIBE rung '{raw}' is not auto|1|2"),
            };
        }

        return new SubscribeRequest { Sid = sid, Rung = rung };
    }
}
