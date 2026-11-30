// A guest cookie identifies one private save. Only active players need a live engine.
import { createHash, randomBytes } from "node:crypto";
const lifetime = 90 * 86400000;
const busy = () => Object.assign(Error("Solo play is busy. Please try again shortly."), { status: 503 });

export function guestTrails(db, createGame, secure) {
  db.exec("CREATE TABLE IF NOT EXISTS guest_trails(id TEXT PRIMARY KEY, state TEXT, touched INTEGER NOT NULL)");
  const active = new Map();
  const read = db.prepare("SELECT state FROM guest_trails WHERE id=?");
  const store = db.prepare("UPDATE guest_trails SET state=?, touched=? WHERE id=?");
  let nextSweep = 0, starts = 0, windowEnd = 0;
  function identity(req) {
    const secret = /(?:^|; *)trailGuest=([\w-]{43})(?:;|$)/.exec(req.headers.cookie || "")?.[1];
    return secret && { secret, id: createHash("sha256").update(secret).digest("hex") };
  }
  function sweep() {
    const now = Date.now();
    if (now < nextSweep) return;
    nextSweep = now + 60000;
    for (const [id, entry] of active) {
      if (!entry.connections && now - entry.last > 60000 && !entry.closing)
        entry.closing = entry.game.close().finally(() => active.delete(id));
    }
    db.prepare("DELETE FROM guest_trails WHERE touched<?").run(now - lifetime);
  }
  function start(req, res) {
    sweep();
    let person = identity(req);
    if (!person || !read.get(person.id)) {
      if (Date.now() >= windowEnd) { starts = 0; windowEnd = Date.now() + 60000; }
      if (starts >= 120 || db.prepare("SELECT COUNT(*) AS n FROM guest_trails").get().n >= 10000) throw busy();
      const secret = randomBytes(32).toString("base64url");
      person = { secret, id: createHash("sha256").update(secret).digest("hex") };
      db.prepare("INSERT INTO guest_trails VALUES(?,NULL,?)").run(person.id, Date.now());
      starts++;
    }
    res.setHeader("Set-Cookie", `trailGuest=${person.secret}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${lifetime / 1000}${secure ? "; Secure" : ""}`);
  }
  async function forward(req, res, route) {
    const person = identity(req);
    if (!person || !["state","action","events","lease"].includes(route))
      throw Object.assign(Error("Open Play solo on the homepage."), { status: 401 });
    let entry = active.get(person.id);
    if (entry?.closing) { await entry.closing; entry = active.get(person.id); }
    if (!entry) {
      const save = read.get(person.id);
      if (!save) throw Object.assign(Error("Open Play solo on the homepage."), { status: 401 });
      if (active.size >= 120) throw busy();
      const game = createGame(save.state, state => store.run(state, Date.now(), person.id));
      if (!save.state) game.addInvitation("guest", "Solo Neighbor");
      game.db.prepare("INSERT INTO sessions VALUES(?,?,?,?)").run(person.id, "guest", "player", Date.now());
      entry = { game, connections: 0, last: Date.now() };
      active.set(person.id, entry);
    }
    entry.connections++;
    entry.last = Date.now();
    res.once("close", () => { entry.connections--; entry.last = Date.now(); });
    req.headers.cookie = "trailSolo=" + person.secret;
    req.url = req.url.slice("/play".length);
    entry.game.server.emit("request", req, res);
  }
  return { start, forward, sweep, close: () => Promise.all([...active.values()].map(e => e.game.close())) };
}
