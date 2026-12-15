"""Serve the planner and its local, versioned JSON store on loopback."""
import hashlib
import json
import os
from pathlib import Path
import tempfile
from datetime import datetime
from threading import Lock
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from urllib.parse import parse_qs, urlsplit

ROOT = Path(__file__).resolve().parent
DATA = ROOT / '数据'
HISTORY = DATA / '历史备份'
CURRENT = DATA / '当前数据.json'
PORT = int(os.environ.get('SHIXU_PORT', 8771))
HOST = f'127.0.0.1:{PORT}'

def encode(value):
    return json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False).encode()

def validate(value, *, gate=True):
    # gate=True（默认）：写入与档案口径——countdowns 条目与 events/tasks 同门槛
    # （第 60 轮 fuzz：此前只查列表性，垃圾条目可经 API 直写落盘，把英文
    # TypeError 带进导入预览与倒计时渲染）。
    # gate=False：仅读「当前数据.json」时判定能否原样服务——countdowns 的损坏不在
    # 服务端下「文件损坏」结论。分层契约（第 47 轮，见 bootIntegrity 注释）：
    # 倒计时/偏好形状由客户端启动自检字段级点名并引导恢复；第 60 轮把条目检查
    # 加进共享 validate 时读路径被一并收紧，磁盘 countdowns 损坏退化成「服务端
    # damaged → 通用文案」，字段级文案与自动展开备份面板的产品行为回归
    # （backup-browser ⑤ / slips-week ⑨，第 61 轮修复）。
    if not isinstance(value, dict) or not all(isinstance(value.get(k), list) for k in ('events', 'tasks')):
        raise ValueError('invalid planner')
    for item in value['events'] + value['tasks']:
        if not isinstance(item, dict) or not isinstance(item.get('title'), str) or not isinstance(item.get('id'), str):
            raise ValueError('invalid item')
    if gate:
        cds = value.get('countdowns')
        if cds is not None:
            if not isinstance(cds, list):
                raise ValueError('invalid countdowns')
            for item in cds:
                if not isinstance(item, dict):
                    raise ValueError('invalid countdown item')
    return value

def write(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        temp = f.name
        try:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
            os.replace(temp, path)
        finally:
            Path(temp).unlink(missing_ok=True)

def archive(data, label, *, checkpoint=False, suffix='json'):
    digest = hashlib.sha256(data).hexdigest()[:12]
    if not checkpoint:
        existing = next(HISTORY.glob(f'*-{digest}.{suffix}'), None)
        if existing:
            return existing.name
    stamp = datetime.now().strftime('%Y-%m-%d_%H-%M-%S-%f')
    name = f'{stamp}-{label}-{digest}.{suffix}'
    write(HISTORY / name, data)
    return name

STORE_LOCK = Lock()

# 第 47 轮 · 备份历史浏览器：档案条目含时间/规模/计数/可读性，供前端列表直出。
# 逐份读取有成本（上百份 × 数百 KB），按 (mtime, size) 记忆化——重开面板零重算，
# 新档案因名字不在缓存里自然重读；被覆盖的同名文件靠 mtime 变化失效。
HISTORY_CACHE = {}

def history_names():
    return {p.name for p in HISTORY.glob('*.json')}

def history_entry(path):
    stat = path.stat()
    token = (stat.st_mtime_ns, stat.st_size)
    cached = HISTORY_CACHE.get(path.name)
    if cached and cached[0] == token:
        return cached[1]
    try:
        state = validate(json.loads(path.read_bytes()))
        entry = dict(name=path.name, size=stat.st_size, events=len(state['events']),
                     tasks=len(state['tasks']), countdowns=len(state.get('countdowns', [])))
    except (ValueError, TypeError):
        entry = dict(name=path.name, size=stat.st_size, ok=False)
    HISTORY_CACHE[path.name] = (token, entry)
    return entry

class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT / 'dist'), **kwargs)

    def reply(self, value, status=200):
        data = encode(value)
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def api(self, method):
        if self.headers.get('Host') != HOST:
            return self.reply({}, 403)
        try:
            route = urlsplit(self.path)
            if route.path == '/api/history' and method == 'GET':
                return self.reply([history_entry(p) for p in
                                   sorted(HISTORY.glob('*.json'), key=lambda p: p.name, reverse=True)])
            if route.path == '/api/backup' and method == 'GET':
                # 单份备份概要（只读）：历史浏览器点开一行时取内容，供预览与回滚对账。
                name = (parse_qs(route.query).get('name') or [None])[0]
                if name is None or name not in history_names():
                    return self.reply({}, 404)
                try:
                    state = validate(json.loads((HISTORY / name).read_bytes()))
                except (ValueError, TypeError):
                    return self.reply(dict(name=name, ok=False))
                return self.reply(dict(name=name, state=state))
            data = CURRENT.read_bytes() if CURRENT.exists() else None
            version = hashlib.sha256(data).hexdigest() if data is not None else None
            try:
                # 读当前数据：countdowns 走宽松口径（gate=False）——损坏交客户端
                # bootIntegrity 字段级点名；events/tasks 照旧由服务端守。
                state = validate(json.loads(data), gate=False) if data is not None else None
            except (ValueError, TypeError):
                state = None
            damaged = data is not None and state is None
            if method == 'GET' and route.path == '/api/planner':
                if damaged:
                    return self.reply(dict(version=version, state=None, recoveryRequired=True))
                return self.reply(dict(version=version, state=state))
            if method != 'POST' or route.path not in ('/api/planner','/api/archive','/api/restore','/api/backup-delete'):
                return self.reply({},404)
            if self.headers.get('Origin') != 'http://' + HOST or self.headers.get_content_type() != 'application/json':
                return self.reply({},403)
            size = int(self.headers.get('Content-Length','0'))
            if not 0 < size <= 64 * 1024 * 1024:
                return self.reply({},413)
            body = json.loads(self.rfile.read(size))
            if not isinstance(body, dict):
                return self.reply({},400)
            if route.path == '/api/backup-delete':
                # 第 48 轮 · 备份管理：只删历史档案，绝不碰当前数据——无需版本号，
                # 恢复模式下也可清理。最新 3 份服务端强制保护（UI 防呆之外的第二道
                # 防线，直连 API 也拒）。删除后同步失效元数据缓存。
                name = body.get('name')
                names = sorted(history_names(), reverse=True)
                if name not in names:
                    return self.reply({},404)
                if name in names[:3]:
                    return self.reply({'error':'最新 3 份备份不可删除。'},409)
                (HISTORY / name).unlink()
                HISTORY_CACHE.pop(name, None)
                return self.reply(dict(ok=True, name=name))
            if body.get('version') != version:
                return self.reply({},409)
            if damaged and route.path != '/api/restore':
                return self.reply({'error':'当前文件损坏，请先恢复一个历史版本。'},409)
            if route.path == '/api/restore':
                name = body['name']
                if name not in history_names():
                    return self.reply({},404)
                try:
                    new = encode(validate(json.loads((HISTORY / name).read_bytes())))
                except (ValueError, TypeError):
                    return self.reply({'error':'所选备份无法读取，请换一个版本。'},409)
            else:
                incoming = validate(body['state'])
                if (route.path == '/api/planner' and state and 'countdowns' in state
                        and 'countdowns' not in incoming):
                    return self.reply({},409)
                new = encode(incoming)
            if route.path == '/api/archive':
                manual = body.get('manual') is True
                name = archive(new, '手动备份' if manual else '浏览器副本', checkpoint=manual)
                return self.reply(dict(version=version, name=name))
            elif new != data:
                if damaged:
                    archive(data, '恢复前损坏文件', suffix='damaged')
                elif data is not None:
                    archive(data,'修改前')
                archive(new,'已保存')
                write(CURRENT,new)
                version = hashlib.sha256(new).hexdigest()
            return self.reply(dict(version=version))
        except (ValueError, TypeError, KeyError, OSError) as exc:
            self.log_error('%s', exc)
            return self.reply({'error':'数据读取或保存失败'},500)

    def do_GET(self):
        if self.path.startswith('/api/'):
            with STORE_LOCK:
                self.api('GET')
        else:
            super().do_GET()

    def do_POST(self):
        with STORE_LOCK:
            self.api('POST')

if __name__ == '__main__':
    HISTORY.mkdir(parents=True,exist_ok=True)
    ThreadingHTTPServer(('127.0.0.1',PORT),Handler).serve_forever()
