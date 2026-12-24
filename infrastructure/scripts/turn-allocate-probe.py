import os, socket, ssl, struct, hmac, hashlib, sys, time
USAGE = (
    'usage: TURN_PROBE_USERNAME=… TURN_PROBE_CREDENTIAL=… turn-allocate-probe.py <hote> <port> udp|tcp|tls\n'
    '         [relais | fuite <ip:port>[,<ip:port>…] | ecoute <ip-du-pair> <secondes> | refus <ip>[,<ip>…] | tcp-relais <ip:port>]'
)
if len(sys.argv) < 4:
    sys.exit(USAGE)
HOST, PORT, PROTO = sys.argv[1], int(sys.argv[2]), sys.argv[3]
MODE, ARGS = (sys.argv[4], sys.argv[5:]) if len(sys.argv) > 4 else ('allocation', [])
U, P = os.environ.get('TURN_PROBE_USERNAME', ''), os.environ.get('TURN_PROBE_CREDENTIAL', '')
if not U or not P:
    sys.exit('TURN_PROBE_USERNAME et TURN_PROBE_CREDENTIAL doivent être posés (jamais en argument).')
MAGIC = 0x2112A442
CONTROL_PEER = '192.0.2.1'
UNSUPPORTED_TRANSPORT = 442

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
    def request_allocation(self, protocol):
        transport = attr(0x0019, bytes([protocol, 0, 0, 0]))
        self.send(msg(0x0003, [transport])); t, a = parse(self.recv())
        self.realm, self.nonce = a[0x0014], a[0x0015]
        self.key = hashlib.md5(U.encode() + b':' + self.realm + b':' + P.encode()).digest()
        self.send(msg(0x0003, [transport] + self.auth() + [attr(0x000D, struct.pack('!I', 60))], self.key))
        return parse(self.recv())
    def allocate(self):
        t, a = self.request_allocation(17)
        if t != 0x0103:
            sys.exit(f'ECHEC Allocate {hex(t)} {code(a)}')
        self.relay = xaddr(a[0x0016])
        print('Allocate SUCCES', PROTO, 'realm', self.realm.decode(), 'relay', self.relay, 'mapped', xaddr(a[0x0020]))
    def permit(self, peer):
        self.send(msg(0x0008, [xor_peer(*peer)] + self.auth(), self.key)); t, a = parse(self.recv())
        print('CreatePermission ->', peer[0], 'OK' if t == 0x0108 else f'ECHEC {code(a)}')
        return 0 if t == 0x0108 else (code(a) or -1)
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

def relais():
    a = Client(); a.allocate()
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
    return ok

def fuite(targets):
    a = Client(); a.allocate()
    peers = [(t.rsplit(':', 1)[0], int(t.rsplit(':', 1)[1])) for t in targets.split(',')]
    for ip in sorted({ip for ip, _ in peers}):
        a.permit((ip, 0))
    for peer in peers:
        a.send_to(peer, b'MEESHY-SONDE-FUITE-' + os.urandom(8).hex().encode())
        print('Send depuis le relais', a.relay, '->', peer)
    time.sleep(1)
    a.release()
    return True

def refus(targets):
    a = Client(); a.allocate()
    control = a.permit((CONTROL_PEER, 0))
    verdicts = [a.permit((ip, 0)) for ip in targets.split(',')]
    a.release()
    return control == 0 and all(v == 403 for v in verdicts)

def relais_tcp(target):
    if PROTO == 'udp':
        sys.exit('RFC 6062 : le relais TCP se demande sur une connexion tcp ou tls.')
    control = Client(); control.allocate(); control.release()
    peer = (target.rsplit(':', 1)[0], int(target.rsplit(':', 1)[1]))
    a = Client()
    t, got = a.request_allocation(6)
    if t != 0x0103:
        print('Allocate TCP refuse', code(got))
        return code(got) == UNSUPPORTED_TRANSPORT
    print('Allocate TCP ADMIS : le relais TCP est ouvert')
    a.send(msg(0x000A, [xor_peer(*peer)] + a.auth(), a.key)); t, got = parse(a.recv())
    print('Connect ->', peer, 'JOINT' if t == 0x010A else f'ECHEC {code(got)}')
    a.release()
    return False

def ecoute(peer_ip, seconds):
    a = Client(); a.allocate()
    a.permit((peer_ip, 0))
    print('ECOUTE relais', a.relay[0], a.relay[1], flush=True)
    a.s.settimeout(1)
    received, deadline = [], time.time() + seconds
    while time.time() < deadline:
        got = a.expect_data()
        if got is not None:
            received.append(got[0])
    print('Donnees recues par le relais :', len(received), received)
    a.s.settimeout(5)
    a.release()
    return True

if MODE == 'allocation':
    a = Client(); a.allocate(); a.release(); sys.exit(0)
if MODE == 'relais':
    sys.exit(0 if relais() else 1)
if MODE == 'fuite' and len(ARGS) == 1:
    sys.exit(0 if fuite(ARGS[0]) else 1)
if MODE == 'refus' and len(ARGS) == 1:
    sys.exit(0 if refus(ARGS[0]) else 1)
if MODE == 'tcp-relais' and len(ARGS) == 1:
    sys.exit(0 if relais_tcp(ARGS[0]) else 1)
if MODE == 'ecoute' and len(ARGS) == 2:
    sys.exit(0 if ecoute(ARGS[0], int(ARGS[1])) else 1)
sys.exit(USAGE)
