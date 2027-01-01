// Only the upstream proxy name is resolved here. Destination addresses are
// passed to that SOCKS5 server in the same binary form supplied by Chrome.
using System;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;

namespace SoloIP
{
    sealed class Server
    {
        public string host { get; set; }
        public int port { get; set; }
        public string username { get; set; }
        public string password { get; set; }
        public int front { get; set; }  // Optional HTTP CONNECT hop, loopback only

        public void Validate()
        {
            if (String.IsNullOrEmpty(host) || host.Length > 253 ||
                port < 1 || port > 65535 || front < 0 || front > 65535)
                throw new Problem("INPUT");
            IPAddress ip;
            if (IPAddress.TryParse(host, out ip))
            {
                if (host.IndexOf('%') >= 0) throw new Problem("INPUT");
                host = ip.ToString();
            }
            else
            {
                foreach (string label in host.Split('.'))
                    if (!Regex.IsMatch(label, @"\A[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\z"))
                        throw new Problem("INPUT");
            }
            foreach (string part in new [] { username, password })
                if (String.IsNullOrEmpty(part) || Encoding.UTF8.GetByteCount(part) > 255 ||
                    part.IndexOfAny(new [] { '\r', '\n', '\0' }) >= 0)
                    throw new Problem("INPUT");
        }
        public string Target()
        {
            return (host.IndexOf(':') >= 0 ? "[" + host + "]" : host) + ":" + port;
        }
    }

    sealed class Relay : IDisposable
    {
        readonly Server server;
        readonly TcpListener listener;
        readonly SemaphoreSlim capacity = new SemaphoreSlim(256, 256);
        volatile bool stopped;
        public string Address { get { return ((IPEndPoint)listener.LocalEndpoint).Address.ToString(); } }
        public int Port { get { return ((IPEndPoint)listener.LocalEndpoint).Port; } }

        public Relay(Server value)
        {
            server = value;
            // A random per-session loopback endpoint reduces the chance of reusing
            // another profile's endpoint while Chrome is restoring its preferences.
            byte[] rand = new byte[2];
            using (var rng = RandomNumberGenerator.Create()) rng.GetBytes(rand);
            var ip = new IPAddress(new byte[] {127, 77, rand[0], (byte)(1 + rand[1] % 254)});
            try { listener = Listen(ip); }
            catch (SocketException) { listener = Listen(IPAddress.Loopback); }
        }

        static TcpListener Listen(IPAddress ip)
        {
            var listener = new TcpListener(ip, 0);
            listener.ExclusiveAddressUse = true;
            try { listener.Start(128); return listener; }
            catch { listener.Stop(); throw; }
        }
        public void Dispose() { stopped = true; listener.Stop(); }

        static async Task<byte[]> Read(Stream stream, int n)
        {
            var bytes = new byte[n];
            for (int i = 0; i < n;)
            {
                int k = await stream.ReadAsync(bytes, i, n-i).ConfigureAwait(false);
                if (k <= 0) throw new EndOfStreamException();
                i += k;
            }
            return bytes;
        }
        static Task Write(Stream stream, params byte[] b)
        {
            return stream.WriteAsync(b, 0, b.Length);
        }

        static async Task<byte[]> AddressAndPort(Stream s, byte kind)
        {
            switch (kind)
            {
                case 1: return await Read(s, 6);
                case 4: return await Read(s, 18);
                case 3:
                    int count = (await Read(s, 1))[0];
                    if (count == 0) throw new InvalidDataException();
                    byte[] body = await Read(s, count + 2);
                    byte[] encoded = new byte[body.Length + 1];
                    encoded[0] = (byte)count;
                    Buffer.BlockCopy(body, 0, encoded, 1, body.Length);
                    return encoded;
                default: throw new InvalidDataException();
            }
        }
        public readonly string Secret = NewSecret();
        static string NewSecret() {
            byte[] bytes=new byte[32];
            using (var random=RandomNumberGenerator.Create()) random.GetBytes(bytes);
            return Convert.ToBase64String(bytes);
        }
        sealed class Target {
            public byte[] destination, header, remainder;
        }
        static Task Response(Stream s, string status) {
            return Write(s,Encoding.ASCII.GetBytes("HTTP/1.1 "+status+"\r\nConnection: close\r\nContent-Length: 0\r\n\r\n"));
        }
        async Task<Target> Request(Stream s) {
            byte[] buf=new byte[65536];
            int count=0,end=0;
            while(end==0) {
                int n=await s.ReadAsync(buf,count,buf.Length-count);
                if(n==0) throw new InvalidDataException();
                int from=Math.Max(3,count);
                count+=n;
                for(int i=from;i<count;i++) {
                    if(buf[i]==10 && buf[i-1]==13 && buf[i-2]==10 && buf[i-3]==13) {end=i+1;break;}
                }
            }
            var latin=Encoding.GetEncoding(28591);
            string[] lines=latin.GetString(buf,0,end-4).Split(new[]{"\r\n"},StringSplitOptions.None);
            string expected="Basic "+Convert.ToBase64String(Encoding.ASCII.GetBytes("profile:"+Secret));
            bool authenticated=false;
            var headers=new StringBuilder();
            for(int i=1;i<lines.Length;i++) {
                int colon=lines[i].IndexOf(':');
                if(colon<=0 || !Regex.IsMatch(lines[i].Substring(0,colon),@"\A[!#$%&'*+.^_\x60|~0-9A-Za-z-]+\z") ||
                   lines[i].IndexOfAny(new[]{'\r','\n','\0'})>=0) throw new InvalidDataException();
                string name=lines[i].Substring(0,colon).ToLowerInvariant();
                if(name=="proxy-authorization") {
                    authenticated=String.Equals(lines[i].Substring(colon+1).Trim(),expected,StringComparison.Ordinal);
                } else if(name!="proxy-connection" && name!="connection" && name!="host")
                    headers.Append(lines[i]).Append("\r\n");
            }
            if(!authenticated) {
                await Response(s,"407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm=\"ProfileIP\"");
                return null;
            }
            var row=lines[0].Split(' ');
            if(row.Length!=3 || !Regex.IsMatch(row[0],@"\A[A-Z]+\z") ||
               (row[2]!="HTTP/1.1" && row[2]!="HTTP/1.0")) throw new InvalidDataException();
            bool tunnel=row[0]=="CONNECT";
            Uri uri;
            if(!Uri.TryCreate(tunnel?"http://"+row[1]:row[1],UriKind.Absolute,out uri)
               || uri.Scheme!="http" || uri.UserInfo!="" || uri.Port<1 || uri.Fragment!=""
               || (tunnel && !Regex.IsMatch(row[1],@"\A(?:\[[0-9a-fA-F:.]+\]|[A-Za-z0-9.-]+):\d+\z")))
                throw new InvalidDataException();
            var t=new Target();
            string host=uri.IdnHost.Trim('[',']');
            using(var req=new MemoryStream()) {
                req.Write(new byte[]{5,1,0},0,3);
                IPAddress ip;
                if(IPAddress.TryParse(host,out ip)){
                    byte[] address=ip.GetAddressBytes();
                    req.WriteByte((byte)(address.Length==4?1:4));
                    req.Write(address,0,address.Length);
                } else {
                    byte[] domain=Encoding.ASCII.GetBytes(host);
                    if(domain.Length==0 || domain.Length>255) throw new InvalidDataException();
                    req.WriteByte(3); req.WriteByte((byte)domain.Length);
                    req.Write(domain,0,domain.Length);
                }
                req.WriteByte((byte)(uri.Port>>8));req.WriteByte((byte)uri.Port);
                t.destination=req.ToArray();
            }
            if(!tunnel) t.header=latin.GetBytes(row[0]+" "+uri.PathAndQuery+" HTTP/1.1\r\nHost: "+uri.Authority+
                "\r\n"+headers.ToString()+"Connection: close\r\n\r\n");
            t.remainder=new byte[count-end];
            Buffer.BlockCopy(buf,end,t.remainder,0,count-end);
            return t;
        }

        static async Task ViaFront(Stream stream, Server cfg)
        {
            string addr = cfg.Target();
            byte[] query = Encoding.ASCII.GetBytes("CONNECT " + addr + " HTTP/1.1\r\nHost: " + addr + "\r\n\r\n");
            await Write(stream, query);
            var buf = new byte[8192];
            for (int i=0; i < buf.Length; i++)
            {
                if (await stream.ReadAsync(buf, i, 1) == 0) break;
                if (i < 3 || buf[i-3] != 13 || buf[i-2] != 10 || buf[i-1] != 13 || buf[i] != 10) continue;
                if (Regex.IsMatch(Encoding.ASCII.GetString(buf,0,i+1), @"\AHTTP/1\.[01] 200(?: |\r)")) return;
                break;
            }
            throw new Problem("FRONT");
        }

        static TcpClient NewRemote(Server cfg)
        {
            bool ipv6 = cfg.front == 0 && cfg.host.IndexOf(':') >= 0;
            return new TcpClient(ipv6 ? AddressFamily.InterNetworkV6 : AddressFamily.InterNetwork) { NoDelay = true };
        }
        static async Task Login(TcpClient remote, Server cfg)
        {
            if (cfg.front > 0)
            {
                try
                {
                    await remote.ConnectAsync(IPAddress.Loopback, cfg.front);
                    await ViaFront(remote.GetStream(), cfg);
                }
                catch (Exception) { throw new Problem("FRONT"); }
            }
            else await remote.ConnectAsync(cfg.host, cfg.port);
            var s = remote.GetStream();
            await Write(s, 5, 1, 2); // RFC 1928. Require username/password, no downgrade.
            byte[] choice = await Read(s, 2);
            if (choice[0] != 5 || choice[1] != 2) throw new Problem("METHOD");
            byte[] user = Encoding.UTF8.GetBytes(cfg.username);
            byte[] pass = Encoding.UTF8.GetBytes(cfg.password);
            byte[] auth = new byte[user.Length + pass.Length + 3];
            try
            {
                auth[0]=1; auth[1]=(byte)user.Length;
                Buffer.BlockCopy(user, 0, auth, 2, user.Length);
                auth[user.Length+2]=(byte)pass.Length;
                Buffer.BlockCopy(pass, 0, auth, user.Length+3, pass.Length);
                await Write(s, auth);
            }
            finally
            {
                Array.Clear(user, 0, user.Length);
                Array.Clear(pass, 0, pass.Length);
                Array.Clear(auth, 0, auth.Length);
            }
            byte[] result = await Read(s, 2);
            if (result[0] != 1 || result[1] != 0) throw new Problem("AUTH");
        }

        static async Task Authenticate(TcpClient remote, Server cfg)
        {
            try
            {
                using (var timeout = new CancellationTokenSource(12000))
                using (timeout.Token.Register(remote.Close))
                {
                    await Login(remote, cfg);
                    if (timeout.IsCancellationRequested) throw new Problem("UPSTREAM");
                }
            }
            catch (Problem) { throw; }
            catch (Exception) { throw new Problem("UPSTREAM"); }
        }
        public static async Task Probe(Server cfg)
        {
            using (var remote = NewRemote(cfg)) await Authenticate(remote, cfg);
        }

        static async Task Copy(TcpClient from, TcpClient to)
        {
            try
            {
                await from.GetStream().CopyToAsync(to.GetStream(), 32768);
                to.Client.Shutdown(SocketShutdown.Send);
            }
            catch (Exception) { from.Close(); to.Close(); }
        }
        async Task Serve(TcpClient local)
        {
            using (local)
            using (var remote = NewRemote(server))
            {
                
                local.NoDelay = true;
                var stream = local.GetStream();
                Target request;
                using (var timer = new CancellationTokenSource(10000))
                using (timer.Token.Register(local.Close)) request = await Request(stream);
                if(request==null) return;
                bool rejected = false;
                try
                {
                    await Authenticate(remote, server);
                    Program.Report("OK");
                }
                catch (Problem p)
                {
                    Program.Report(p.Code);
                    rejected = true;
                }
                if (rejected)
                {
                    await Response(stream,"502 Bad Gateway");
                    return;
                }
                var upstream = remote.GetStream();
                byte reply;
                using (var timer = new CancellationTokenSource(20000))
                using (timer.Token.Register(remote.Close))
                {
                    await Write(upstream, request.destination);
                    byte[] head = await Read(upstream, 4);
                    if (head[0] != 5 || head[2] != 0) throw new InvalidDataException();
                    await AddressAndPort(upstream, head[3]);
                    reply = head[1];
                }
                if(reply!=0) {await Response(stream,"502 Bad Gateway");return;}
                if(request.header==null) await Write(stream, Encoding.ASCII.GetBytes("HTTP/1.1 200 Connection Established\r\n\r\n"));
                else await Write(upstream, request.header);
                if(request.remainder.Length>0) await Write(upstream,request.remainder);
                Task send = Copy(local, remote);
                Task receive = Copy(remote, local);
                await Task.WhenAny(send, receive);
                await Task.WhenAny(Task.WhenAll(send, receive), Task.Delay(5000));
            }
        }

        async void Handle(TcpClient client)
        {
            try { await Serve(client); }
            catch (Exception) { client.Close(); } // A closed tab or handshake failure ends this tunnel only.
            finally { capacity.Release(); }
        }
        public async void Start()
        {
            try
            {
                while (!stopped)
                {
                    var local = await listener.AcceptTcpClientAsync();
                    if (capacity.Wait(0)) Handle(local);
                    else local.Close();
                }
            }
            catch (Exception) { if (!stopped) Environment.Exit(4); }
        }
    }
}
