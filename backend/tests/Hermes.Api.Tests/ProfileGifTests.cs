using System.Buffers.Binary;
using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using Hermes.Application;
using Hermes.Infrastructure;
using ImageMagick;
using ImageMagick.Drawing;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace Hermes.Api.Tests;

public sealed partial class PermissionManagementTests
{
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Animated_profile_media_preserves_frames_and_company_isolation(bool background)
    {
        using var owner = await Register(); using var colleague = await Register(); using var foreign = await Register();
        var company = await Company(owner); await Join(owner, colleague, company.Id); await Company(foreign);
        var profilePath = $"/api/v1/people/{owner.User.Id}";
        var profile = (await owner.Client.GetFromJsonAsync<PersonProfile>(profilePath))!;
        var path = profilePath + (background ? "/card-background" : "/avatar");
        var uploadPath = background ? "/api/v1/people/me/card-background" : path;
        var source = ProfileImageProcessingTests.Animation();
        var saved = await ScopeOk<PersonSummary>(await SendPhoto(owner, uploadPath, profile.Version, source));
        Assert.NotNull(background ? saved.CardBackgroundRevision : saved.AvatarRevision);
        Assert.Equal(HttpStatusCode.Conflict, (await SendPhoto(owner, uploadPath, profile.Version, source)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await foreign.Client.GetAsync(path)).StatusCode);
        var response = await colleague.Client.GetAsync(path);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("image/gif", response.Content.Headers.ContentType?.MediaType);
        Assert.True(response.Headers.CacheControl?.NoStore);
        Assert.Equal("nosniff", Assert.Single(response.Headers.GetValues("X-Content-Type-Options")));
        var bytes = await response.Content.ReadAsByteArrayAsync();
        using var frames = new MagickImageCollection(bytes);
        Assert.Equal(2, frames.Count);
        Assert.Equal(7u, frames[0].AnimationDelay);
        Assert.Equal(13u, frames[1].AnimationDelay);
        Assert.Equal(3u, frames[0].AnimationIterations);
        Assert.DoesNotContain("private-metadata", Encoding.UTF8.GetString(bytes));
        await using var db = FleetFixture.CreateContext(fixture.ApplicationConnection, new TenantContext());
        var stored = background
            ? await db.UserCardBackgrounds.Where(x => x.UserId == owner.User.Id).Select(x => x.Bytes).SingleAsync()
            : await db.UserAvatars.Where(x => x.UserId == owner.User.Id).Select(x => x.Bytes).SingleAsync();
        Assert.Equal(bytes, stored);
        Assert.Equal(Convert.ToHexStringLower(SHA256.HashData(bytes)), background ? saved.CardBackgroundRevision : saved.AvatarRevision);
        Assert.True(await db.SystemAuditEvents.AnyAsync(x => x.TargetSubject == owner.User.Id
            && x.Action == (background ? "user.card_background_changed" : "user.avatar_changed")));
        if (!background)
            Assert.Equal(HttpStatusCode.Forbidden, (await SendPhoto(colleague, path, profile.Version + 1, source)).StatusCode);
        var membership = await Access(owner, colleague.User.Id);
        await ScopeOk<TenantAccess>(await owner.Client.PatchAsJsonAsync($"/api/v1/members/{colleague.User.Id}/status", new { isActive = false, membership.Version }));
        Assert.Equal(HttpStatusCode.NotFound, (await colleague.Client.GetAsync(path)).StatusCode);
    }
}

public sealed class ProfileImageProcessingTests
{
    internal static byte[] Animation(uint width = 4, uint height = 2, int count = 2)
    {
        using var images = new MagickImageCollection();
        for (var i = 0; i < count; i++)
        {
            var frame = new MagickImage(MagickColors.Transparent, width, height)
            {
                AnimationDelay = i % 2 == 0 ? 7u : 13u,
                AnimationIterations = 3,
                GifDisposeMethod = GifDisposeMethod.Background,
                Comment = "private-metadata",
            };
            new Drawables().FillColor(i % 2 == 0 ? MagickColors.Red : MagickColors.Blue)
                .Rectangle(0, 0, width - 2, height - 1).Draw(frame);
            images.Add(frame);
        }
        return images.ToByteArray(MagickFormat.Gif);
    }

    [Theory]
    [InlineData(4, 2)]
    [InlineData(1024, 16)]
    public void Avatar_GIF_is_reencoded_with_animation_transparency_and_size_limit(int width, int height)
    {
        var input = Animation((uint)width, (uint)height);
        var output = ImageProcessing.Normalize(new([.. input, .. "trailing-private-data"u8], "avatar.gif", 1), avatar: true);
        Assert.True(ImageProcessing.IsGif(output));
        Assert.DoesNotContain("private-metadata", Encoding.UTF8.GetString(output));
        Assert.DoesNotContain("trailing-private-data", Encoding.UTF8.GetString(output));
        using var frames = new MagickImageCollection(output);
        Assert.Equal(2, frames.Count);
        frames.Coalesce();
        Assert.Equal((uint)Math.Min(width, 512), frames[0].Width);
        Assert.Equal(7u, frames[0].AnimationDelay);
        Assert.Equal(13u, frames[1].AnimationDelay);
        Assert.Equal(3u, frames[0].AnimationIterations);
        Assert.NotEqual(frames[0].ToByteArray(MagickFormat.Rgba), frames[1].ToByteArray(MagickFormat.Rgba));
        if (width <= 512)
        {
            using var original = new MagickImageCollection(input);
            original.Coalesce();
            for (var index = 0; index < frames.Count; index++)
            {
                var before = original[index].ToByteArray(MagickFormat.Rgba);
                var after = frames[index].ToByteArray(MagickFormat.Rgba);
                Assert.Equal(before.Length, after.Length);
                for (var pixel = 0; pixel < before.Length; pixel += 4)
                {
                    Assert.Equal(before[pixel + 3], after[pixel + 3]);
                    // The RGB channels of a fully transparent pixel have no visible value.
                    if (before[pixel + 3] != 0) Assert.Equal(before.AsSpan(pixel, 3).ToArray(), after.AsSpan(pixel, 3).ToArray());
                }
            }
        }
    }

    [Fact]
    public void GIF_rejects_broken_containers_large_canvases_and_excessive_animation_before_decoding()
    {
        var source = Animation();
        Assert.Equal("invalid_image", Assert.Throws<ManagementException>(() => ImageProcessing.Normalize(new(source[..20], "bad.gif", 1), true)).Code);
        var large = (byte[])source.Clone();
        BinaryPrimitives.WriteUInt16LittleEndian(large.AsSpan(6), 8193);
        Assert.Equal("image_dimensions", Assert.Throws<ManagementException>(() => ImageProcessing.Normalize(new(large, "large.gif", 1), true)).Code);
        var many = Animation(count: 301);
        Assert.Equal("image_animation", Assert.Throws<ManagementException>(() => ImageProcessing.Normalize(new(many, "long.gif", 1), true)).Code);
        var costly = Animation(count: 10);
        BinaryPrimitives.WriteUInt16LittleEndian(costly.AsSpan(6), 8192);
        BinaryPrimitives.WriteUInt16LittleEndian(costly.AsSpan(8), 1024);
        Assert.Equal("image_animation", Assert.Throws<ManagementException>(() => ImageProcessing.Normalize(new(costly, "costly.gif", 1), true)).Code);
        Assert.Equal("image_size", Assert.Throws<ManagementException>(() => ImageProcessing.Normalize(new(new byte[ImageProcessing.MaxBytes + 1], "big.gif", 1), true)).Code);
        Assert.Equal("image_type", Assert.Throws<ManagementException>(() => ImageProcessing.Normalize(new(source, "car.gif", 1), false)).Code);
    }
}
