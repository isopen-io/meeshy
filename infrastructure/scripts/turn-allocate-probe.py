import json, os, socket, ssl, struct, hmac, hashlib, sys
if len(sys.argv) not in (5, 6):
    sys.exit('usage: turn-allocate-probe.py <hote> <port> udp|tcp|tls <cred.json {"u","p"}> [relais]')
HOST, PORT, PROTO, CRED = sys.argv[1], int(sys.argv[2]), sys.argv[3], sys.argv[4]
RELAY = len(sys.argv) == 6 and sys.argv[5] == 'relais'
c = json.load(open(CRED)); U, P = c['u'], c['p']
MAGIC = 0x2112A442

def attr(t, v):
    return struct.pack('!HH', t, len(v)) + v + b'\0' * ((4 - len(v) % 4) % 4)

def xor_peer(ip, port):
    return attr(0x0012, struct.pack('!BBH', 0, 1, port ^ (MAGIC >> 16)) + struct.pack('!I', struct.unpack('!I', socket.inet_aton(ip))[0] ^ MAGIC))

def xaddr(v):
    port = struct.unpack('!H', v[2:4])[0] ^ (MAGIC >> 16)
    ip = struct.unpack('!I', v[4:8])[0] ^ MAGIC
    return socket.inet_ntoa(struct.pack('!I', ip)), port

def msg(mtype, attrs, key=None):
    tid = os.urandom(12)
    body = b''.join(attrs)
    if key:
        hdr = struct.pack('!HHI', mtype, len(body) + 24, MAGIC) + tid
        body += attr(0x0008, hmac.new(key, hdr + body, hashlib.sha1).digest())
    return struct.pack('!HHI', mtype, len(body), MAGIC) + tid + body

def parse(d):
    t, l, _ = struct.unpack('!HHI', d[:8]); i = 20; out = {}
    while i < 20 + l:
        at, al = struct.unpack('!HH', d[i:i+4]); out[at] = d[i+4:i+4+al]; i += 4 + al + ((4 - al % 4) % 4)
    return t, out

def code(a):
    v = a.get(0x0009, b'\0\0\0\0'); return v[2] * 100 + v[3]

class Client:
    def __init__(self):
        if PROTO == 'udp':
            self.s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); self.s.settimeout(5)
        else:
            self.s = socket.create_connection((HOST, PORT), timeout=5)
            if PROTO == 'tls':
                self.s = ssl.create_default_context().wrap_socket(self.s, server_hostname=HOST)
    def send(self, m):
        self.s.sendto(m, (HOST, PORT)) if PROTO == 'udp' else self.s.sendall(m)
    def recv(self):
        if PROTO == 'udp':
            return self.s.recv(4096)
        h = b''
        while len(h) < 20: h += self.s.recv(20 - len(h))
        l = struct.unpack('!H', h[2:4])[0]; b = b''
        while len(b) < l: b += self.s.recv(l - len(b))
        return h + b
    def auth(self):
        return [attr(0x0006, U.encode()), attr(0x0014, self.realm), attr(0x0015, self.nonce)]
    def allocate(self):
        transport = attr(0x0019, bytes([17, 0, 0, 0]))
        self.send(msg(0x0003, [transport])); t, a = parse(self.recv())
        self.realm, self.nonce = a[0x0014], a[0x0015]
        self.key = hashlib.md5(U.encode() + b':' + self.realm + b':' + P.encode()).digest()
        self.send(msg(0x0003, [transport] + self.auth() + [attr(0x000D, struct.pack('!I', 60))], self.key))
        t, a = parse(self.recv())
        if t != 0x0103:
            sys.exit(f'ECHEC Allocate {hex(t)} {code(a)}')
        self.relay = xaddr(a[0x0016])
        print('Allocate SUCCES', PROTO, 'realm', self.realm.decode(), 'relay', self.relay, 'mapped', xaddr(a[0x0020]))
    def permit(self, peer):
        self.send(msg(0x0008, [xor_peer(*peer)] + self.auth(), self.key)); t, a = parse(self.recv())
        print('CreatePermission ->', peer[0], 'OK' if t == 0x0108 else f'ECHEC {code(a)}')
    def send_to(self, peer, data):
        self.send(msg(0x0016, [xor_peer(*peer), attr(0x0013, data)]))
    def expect_data(self):
        try:
            t, a = parse(self.recv())
        except socket.timeout:
            return None
        return (xaddr(a[0x0012]), a.get(0x0013)) if t == 0x0017 else None
    def release(self):
        self.send(msg(0x0004, [attr(0x000D, struct.pack('!I', 0))] + self.auth(), self.key))
        print('Refresh(0) ->', hex(parse(self.recv())[0]))

a = Client(); a.allocate()
if not RELAY:
    a.release(); sys.exit(0)
b = Client(); b.allocate()
a.permit(b.relay); b.permit(a.relay)
ok = True
for src, dst, name in ((a, b, 'A -> B'), (b, a, 'B -> A')):
    payload = os.urandom(16)
    src.send_to(dst.relay, payload)
    got = dst.expect_data()
    arrived = got is not None and got[1] == payload
    ok = ok and arrived
    print('Donnees relais', name, 'ARRIVEES depuis' if arrived else 'PERDUES', got[0] if got else '')
a.release(); b.release()
sys.exit(0 if ok else 1)
