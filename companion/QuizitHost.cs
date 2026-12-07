using System;
using System.Diagnostics;
using System.IO;
using System.Threading.Tasks;

internal static class QuizitHost
{
    private static async Task CopyFrames(Stream source, Stream destination)
    {
        var buffer = new byte[8192];
        int length;
        while ((length = await source.ReadAsync(buffer, 0, buffer.Length)) != 0)
        {
            await destination.WriteAsync(buffer, 0, length);
            await destination.FlushAsync();
        }
    }

    private static int Main()
    {
        string directory = AppDomain.CurrentDomain.BaseDirectory;
        string node = File.ReadAllText(Path.Combine(directory, "node-path.txt")).Trim();
        var settings = new ProcessStartInfo(node, "\""+ Path.Combine(directory, "server.mjs") + "\"")
        {
            UseShellExecute = false,
            CreateNoWindow = true,
            WorkingDirectory = directory,
            RedirectStandardInput = true,
            RedirectStandardOutput = true
        };
        using (var child = Process.Start(settings))
        {
            Task input = CopyFrames(Console.OpenStandardInput(), child.StandardInput.BaseStream);
            Task output = CopyFrames(child.StandardOutput.BaseStream, Console.OpenStandardOutput());
            Task.WaitAny(input, output);
            child.StandardInput.Close();
            if (!child.WaitForExit(5000)) child.Kill();
            return child.ExitCode;
        }
    }
}
