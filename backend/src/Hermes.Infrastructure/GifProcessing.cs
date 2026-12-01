using System.Buffers.Binary;
using Hermes.Application;
using ImageMagick;

namespace Hermes.Infrastructure;

internal static class GifProcessing
{
    internal const int MaxFrames = 300;
    private const long MaxDecodedPixels = 80_000_000;
    private static readonly object ProcessingLock = new();

    internal static byte[] Normalize(byte[] bytes, int max)
    {
        // Inspect the complete container before allocating decoded frames. Compressed file size
        // alone does not bound an animation's memory use, canvas size or frame count.
        var frames = Inspect(bytes);
        lock (ProcessingLock)
        {
            try
            {
                using var images = new MagickImageCollection();
                images.Read(bytes, MagickFormat.Gif);
                if (images.Count != frames) throw Invalid();
                images.Coalesce();
                foreach (var image in images)
                {
                    image.Strip();
                    image.Resize(new MagickGeometry((uint)max, (uint)max) { Greater = true });
                    image.ResetPage();
                }
                // Keep full composited frames: cropping optimizations can replace transparent
                // canvas borders with the GIF palette's opaque background color.
                using var output = new MemoryStream();
                images.Write(output, MagickFormat.Gif);
                if (output.Length > ImageProcessing.MaxBytes)
                    throw UserAccounts.Error(413, "image_size", "Az újrakódolt GIF túl nagy. Válassz kisebb vagy rövidebb animációt.");
                return output.ToArray();
            }
            catch (ManagementException) { throw; }
            catch (MagickException) { throw Invalid(); }
        }
    }

    private static int Inspect(byte[] bytes)
    {
        if (bytes.Length < 13) throw Invalid();
        var width = BinaryPrimitives.ReadUInt16LittleEndian(bytes.AsSpan(6));
        var height = BinaryPrimitives.ReadUInt16LittleEndian(bytes.AsSpan(8));
        if (width is < 1 or > 8192 || height is < 1 or > 8192 || (long)width * height > 16_000_000)
            throw UserAccounts.Error(400, "image_dimensions", "Legfeljebb 16 megapixeles, oldalanként legfeljebb 8192 képpontos képet válassz.");
        var position = 13;
        var frames = 0;
        SkipPalette(bytes[10]);
        while (position < bytes.Length)
        {
            switch (bytes[position++])
            {
                case 0x21: // Extension: graphic control, application, comment or plain text.
                    Skip(1);
                    SkipBlocks();
                    break;
                case 0x2c: // Image descriptor, optional palette, LZW code size and data blocks.
                    Require(9);
                    var left = BinaryPrimitives.ReadUInt16LittleEndian(bytes.AsSpan(position));
                    var top = BinaryPrimitives.ReadUInt16LittleEndian(bytes.AsSpan(position + 2));
                    var frameWidth = BinaryPrimitives.ReadUInt16LittleEndian(bytes.AsSpan(position + 4));
                    var frameHeight = BinaryPrimitives.ReadUInt16LittleEndian(bytes.AsSpan(position + 6));
                    if (frameWidth < 1 || frameHeight < 1 || left + frameWidth > width || top + frameHeight > height) throw Invalid();
                    if (++frames > MaxFrames || (long)width * height * frames > MaxDecodedPixels)
                        throw UserAccounts.Error(400, "image_animation", "A GIF legfeljebb 300 képkockát és összesen 80 millió képpontot tartalmazhat. Válassz kisebb vagy rövidebb animációt.");
                    var packed = bytes[position + 8];
                    Skip(9);
                    SkipPalette(packed);
                    Require(1);
                    if (bytes[position++] is < 2 or > 8) throw Invalid();
                    SkipBlocks();
                    break;
                case 0x3b:
                    if (frames == 0) throw Invalid();
                    return frames; // Trailing bytes are discarded when pixels are re-encoded.
                default:
                    throw Invalid();
            }
        }
        throw Invalid();

        void Require(int count) { if (count > bytes.Length - position) throw Invalid(); }
        void Skip(int count) { Require(count); position += count; }
        void SkipPalette(byte packed) { if ((packed & 0x80) != 0) Skip(3 * (1 << ((packed & 7) + 1))); }
        void SkipBlocks()
        {
            while (true)
            {
                Require(1);
                var count = bytes[position++];
                if (count == 0) return;
                Skip(count);
            }
        }
    }

    private static ManagementException Invalid() => UserAccounts.Error(400, "invalid_image", "A GIF sérült vagy nem olvasható. Válassz másik képfájlt.");
}
