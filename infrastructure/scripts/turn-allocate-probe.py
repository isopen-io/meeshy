import json, os, socket, struct, hmac, hashlib, sys
if len(sys.argv) != 5:
    sys.exit('usage: turn-allocate-probe.py <hote> <port> udp|tcp <cred.json {"u","p"}>')
HOST, PORT, PROTO, CRED = sys.argv[1], int(sys.argv[2]), sys.argv[3], sys.argv[4]
c = json.load(open(CRED)); U, P = c['u'], c['p']
MAGIC = 0x2112A442
def attr(t, v):
    pad = (4 - len(v) % 4) % 4
    return struct.pack('!HH', t, len(v)) + v + b'\0' * pad
def msg(mtype, attrs, key=None):
    tid = os.urandom(12)
    body = b''.join(attrs)
    if key:
        hdr = struct.pack('!HHI', mtype, len(body) + 24, MAGIC) + tid
        mi = hmac.new(key, hdr + body, hashlib.sha1).digest()
        body += attr(0x0008, mi)
    return struct.pack('!HHI', mtype, len(body), MAGIC) + tid + body
def parse(d):
    t, l, _ = struct.unpack('!HHI', d[:8]); i = 20; out = {}
    while i < 20 + l:
        at, al = struct.unpack('!HH', d[i:i+4]); out[at] = d[i+4:i+4+al]; i += 4 + al + ((4 - al % 4) % 4)
    return t, out
def xaddr(v):
    port = struct.unpack('!H', v[2:4])[0] ^ (MAGIC >> 16)
    ip = struct.unpack('!I', v[4:8])[0] ^ MAGIC
    return socket.inet_ntoa(struct.pack('!I', ip)), port
if PROTO == 'udp':
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.settimeout(5)
    send = lambda m: s.sendto(m, (HOST, PORT)); recv = lambda: s.recv(4096)
else:
    s = socket.create_connection((HOST, PORT), timeout=5)
    send = s.sendall
    def recv():
        h = s.recv(20); l = struct.unpack('!H', h[2:4])[0]; b = b''
        while len(b) < l: b += s.recv(l - len(b))
        return h + b
transport = attr(0x0019, bytes([17, 0, 0, 0]))
send(msg(0x0003, [transport])); t, a = parse(recv())
code = a.get(0x0009, b'\0\0\0\0'); print('1er Allocate ->', hex(t), 'code', code[2] * 100 + code[3])
realm, nonce = a[0x0014], a[0x0015]
key = hashlib.md5(U.encode() + b':' + realm + b':' + P.encode()).digest()
send(msg(0x0003, [transport, attr(0x0006, U.encode()), attr(0x0014, realm), attr(0x0015, nonce), attr(0x000D, struct.pack('!I', 60))], key))
t, a = parse(recv())
if t == 0x0103:
    print('Allocate SUCCES', PROTO, 'realm', realm.decode(), 'relay', xaddr(a[0x0016]), 'mapped', xaddr(a[0x0020]), 'lifetime', struct.unpack('!I', a[0x000D])[0])
    send(msg(0x0004, [attr(0x000D, struct.pack('!I', 0)), attr(0x0006, U.encode()), attr(0x0014, realm), attr(0x0015, nonce)], key))
    print('Refresh(0) ->', hex(parse(recv())[0]))
else:
    code = a.get(0x0009, b'\0\0\0\0'); print('ECHEC', hex(t), code[2] * 100 + code[3], a.get(0x0009, b'')[4:])
    sys.exit(1)
