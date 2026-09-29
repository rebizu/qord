using Xunit;
using Qord.Sfu.Protocol;

namespace Qord.Sfu.Tests;

// Control-line framing rules (handoff §2): text lines, UTF-8, '\n'-terminated;
// verb first, then space-separated positional args and k=v arguments, as in
// qov-streaming-spec §2.2. These tests pin the parse surface the whole SFU
// session layer builds on.
public class ControlLineFramingTests
{
    [Fact]
    public void ParsesVerbWithPositionalArgs()
    {
        var line = ControlLine.Parse("JOIN general");

        Assert.Equal("JOIN", line.Verb);
        Assert.Single(line.Positional);
        Assert.Equal("general", line.Positional[0]);
        Assert.Empty(line.Args);
    }

    [Fact]
    public void ParsesKeyValueArgs()
    {
        var line = ControlLine.Parse("SUBSCRIBE 7 rung=auto");

        Assert.Equal("SUBSCRIBE", line.Verb);
        Assert.Equal("7", line.Positional[0]);
        Assert.Equal("auto", line.Args["rung"]);
    }

    [Fact]
    public void ParsesMultipleKeyValueArgs()
    {
        var line = ControlLine.Parse("REPORT loss=1.2 rtt=45000 buf=120");

        Assert.Equal(3, line.Args.Count);
        Assert.Equal("1.2", line.Args["loss"]);
        Assert.Equal("45000", line.Args["rtt"]);
        Assert.Equal("120", line.Args["buf"]);
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    public void RejectsEmptyLine(string text)
    {
        Assert.Throws<ControlLineFormatException>(() => ControlLine.Parse(text));
    }

    [Fact]
    public void BareVerbIsLegalAtTheGenericLayer()
    {
        // "BYE" has no arguments; per-verb strictness lives in typed parsers.
        Assert.Equal("BYE", ControlLine.Parse("BYE").Verb);
    }

    [Fact]
    public void TypedJoinRequiresExactlyOneRoom()
    {
        Assert.Throws<ControlLineFormatException>(() => SfuJoin.Parse(ControlLine.Parse("JOIN")));
        Assert.Equal(("general", "alice"), SfuJoin.Parse(ControlLine.Parse("JOIN general name=alice")));
        Assert.Equal(("general", (string?)null), SfuJoin.Parse(ControlLine.Parse("JOIN general")));
    }

    [Fact]
    public void TypedAuthRequiresExactlyOneToken()
    {
        Assert.Throws<ControlLineFormatException>(() => SfuAuth.Parse(ControlLine.Parse("AUTH")));
        Assert.Equal("tok_abc", SfuAuth.Parse(ControlLine.Parse("AUTH tok_abc")));
    }

    [Fact]
    public void GenericLayerTreatsBareTokensAsPositional()
    {
        // "rung" without '=' is positional at the generic layer ("video" in
        // "PUBLISH 3 video" is the same shape); the typed layer rejects it.
        var line = ControlLine.Parse("SUBSCRIBE 7 rung");

        Assert.Equal(2, line.Positional.Count);
    }

    [Fact]
    public void TypedSubscribeRejectsBareRungToken()
    {
        var line = ControlLine.Parse("SUBSCRIBE 7 rung");

        Assert.Throws<ControlLineFormatException>(() => SfuSubscribe.Parse(line));
    }

    [Fact]
    public void TypedSubscribeParsesSidAndRung()
    {
        Assert.Equal(RungSelection.Auto, SfuSubscribe.Parse(ControlLine.Parse("SUBSCRIBE 7 rung=auto")).Rung);
        Assert.Equal(RungSelection.Rung1, SfuSubscribe.Parse(ControlLine.Parse("SUBSCRIBE 7 rung=1")).Rung);
        Assert.Equal(RungSelection.Rung2, SfuSubscribe.Parse(ControlLine.Parse("SUBSCRIBE 7 rung=2")).Rung);
        Assert.Equal(RungSelection.Auto, SfuSubscribe.Parse(ControlLine.Parse("SUBSCRIBE 7")).Rung);
    }

    [Fact]
    public void EmptyValueParsesAsEmptyString()
    {
        // moderation-core_20260929: the tombstone replay sends `text=` with
        // the row's text cleared — an empty VALUE is legal wire data.
        var parsed = ControlLine.Parse("REPORT loss=");
        Assert.Equal("", parsed.Args["loss"]);
    }

    [Fact]
    public void RejectsDuplicateKeys()
    {
        Assert.Throws<ControlLineFormatException>(() =>
            ControlLine.Parse("REPORT loss=1 loss=2"));
    }

    [Fact]
    public void RejectsVerbWithTrailingWhitespaceTokens()
    {
        // Interior runs of spaces collapse; empty tokens are not positions.
        var line = ControlLine.Parse("JOIN   general  ");

        Assert.Equal("JOIN", line.Verb);
        Assert.Single(line.Positional);
        Assert.Equal("general", line.Positional[0]);
    }

    [Fact]
    public void TryFormatPublishVerb()
    {
        Assert.Equal("PUBLISH 3 video", SfuLines.Publish(3, SfuMedia.Video));
        Assert.Equal("PUBLISH 4 audio", SfuLines.Publish(4, SfuMedia.Audio));
    }
}
