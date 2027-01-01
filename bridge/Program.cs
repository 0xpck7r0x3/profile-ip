// SoloIP v1.0 • Windows / .NET Framework 4.7.2+ / C# 5
using System;
using System.Text;
using System.IO;
using System.Security.Cryptography;
using System.Threading;
using System.Web.Script.Serialization;
using Microsoft.Win32;

namespace SoloIP
{
    sealed class Request
    {
        public string op { get; set; }
        public string ticket { get; set; }
        public Server config { get; set; }
    }

    sealed class Problem : Exception
    {
        public readonly string Code;
        public Problem(string code) { Code = code; }
    }

    static class Program
    {
        public const string Origin = "chrome-extension://pmfbddanohikmndidpeomgbeamhhlidm/";
        public const string Name = "local.soloip.bridge";
        const string RegistryPath = @"Software\Google\Chrome\NativeMessagingHosts\" + Name;
        static readonly string Folder = AppDomain.CurrentDomain.BaseDirectory;
        static readonly string Manifest = Path.Combine(Folder, Name + ".json");
        static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
        static readonly byte[] Entropy = Utf8.GetBytes(Name + "/v1/" + Origin);
        static readonly object OutputLock = new object();
        static readonly Stream Output = Console.OpenStandardOutput();
        static JavaScriptSerializer Json() { return new JavaScriptSerializer { MaxJsonLength = 65536, RecursionLimit = 6 }; }

        static int Register(bool install)
        {
            // This is the only place that touches the registry. No system proxy settings.
            using (var parent = Registry.CurrentUser.OpenSubKey(RegistryPath))
            {
                string existing = parent == null ? null : parent.GetValue("") as string;
                if (parent != null && !String.Equals(existing, Manifest, StringComparison.OrdinalIgnoreCase))
                {
                    Console.WriteLine("Another installation is registered. Remove it from its own folder first.");
                    return 2;
                }
                if (!install && parent == null) return 0;
            }
            if (install)
            {
                var doc = new { name = Name, description = "Profile IP SOCKS5 bridge",
                    path = System.Reflection.Assembly.GetExecutingAssembly().Location,
                    type = "stdio", allowed_origins = new [] { Origin } };
                File.WriteAllText(Manifest, Json().Serialize(doc), Utf8);
                using (var key = Registry.CurrentUser.CreateSubKey(RegistryPath))
                    key.SetValue("", Manifest, RegistryValueKind.String);
            }
            else
            {
                Registry.CurrentUser.DeleteSubKey(RegistryPath, false);
                if (File.Exists(Manifest)) File.Delete(Manifest);
            }
            return 0;
        }
        static string Seal(Server value)
        {
            byte[] data = Utf8.GetBytes(Json().Serialize(value));
            try { return Convert.ToBase64String(ProtectedData.Protect(data, Entropy, DataProtectionScope.CurrentUser)); }
            finally { Array.Clear(data, 0, data.Length); }
        }
        static Server Restore(string token)
        {
            byte[] data = ProtectedData.Unprotect(Convert.FromBase64String(token), Entropy, DataProtectionScope.CurrentUser);
            try { return Json().Deserialize<Server>(Utf8.GetString(data)); }
            finally { Array.Clear(data, 0, data.Length); }
        }

        static void Write(object message)
        {
            byte[] data = Utf8.GetBytes(Json().Serialize(message));
            lock (OutputLock)
            {
                byte[] size = BitConverter.GetBytes(data.Length);
                Output.Write(size, 0, size.Length);
                Output.Write(data, 0, data.Length);
                Output.Flush();
            }
        }
        static string lastStatus = "OK";
        public static void Report(string value)
        {
            lock (OutputLock)
            {
                if (value == lastStatus) return;
                lastStatus = value;
                try { Write(new { status = value }); }
                catch (IOException) { Environment.Exit(0); }
            }
        }

        static void Run()
        {
            // Each Native Messaging port owns one bridge, even for identical profiles.
            // Closing Chrome's pipe ends the process, including any forwarded sockets.
            using (var input = new BinaryReader(Console.OpenStandardInput(), Utf8))
            {
                int length = input.ReadInt32();
                if (length <= 0 || length > 65536) throw new Problem("INPUT");
                byte[] bytes = input.ReadBytes(length);
                if (bytes.Length != length) return;
                Request req;
                try { req = Json().Deserialize<Request>(Utf8.GetString(bytes)); }
                finally { Array.Clear(bytes, 0, bytes.Length); }
                if (req == null) throw new Problem("INPUT");
                if (req.op == "ping") { Write(new { ok = true, version = 2 }); return; }
                if (req.op != "open" && req.op != "resume") throw new Problem("INPUT");
                bool saved = !String.IsNullOrWhiteSpace(req.ticket);
                if (saved == (req.config != null) || (!saved && req.op == "resume")) throw new Problem("INPUT");
                Server server;
                try { server = saved ? Restore(req.ticket) : req.config; }
                catch (Exception) { throw new Problem("VAULT"); }
                if (server == null) throw new Problem("INPUT");
                server.Validate();
                // Verify the account before switching a live profile. On restart listen
                // immediately so the next browser request can retry an offline upstream.
                if (req.op == "open") Relay.Probe(server).GetAwaiter().GetResult();
                string ticket;
                try { ticket = saved ? req.ticket : Seal(server); }
                catch (Exception) { throw new Problem("VAULT"); }
                using (var relay = new Relay(server))
                {
                    Write(new { ok = true, version = 2, ip = relay.Address, port = relay.Port,
                                secret = relay.Secret, ticket = ticket, host = server.host, serverPort = server.port, front = server.front });
                    relay.Start();
                    input.BaseStream.ReadByte();
                }
            }
        }

        static int Main(string[] args)
        {
            if (args.Length == 1 && (args[0] == "--register" || args[0] == "--unregister"))
            {
                try { return Register(args[0] == "--register"); }
                catch (Exception e) { Console.WriteLine(e.Message); return 1; }
            }
            if (args.Length == 0 || !String.Equals(args[0], Origin, StringComparison.Ordinal)) return 3;
            try { Run(); return 0; }
            catch (EndOfStreamException) { return 0; }
            catch (Exception ex)
            {
                var known = ex as Problem;
                try { Write(new { ok = false, error = known == null ? "BRIDGE" : known.Code }); }
                catch (Exception) {}
                return 1;
            }
        }
    }
}
