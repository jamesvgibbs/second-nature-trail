// The event stream supplies the authoritative order, prize recipient and clock.
export function boardModel(view) {
  const { event, players = [], standings = [] } = view;
  const phase = event.pausedPhase || event.phase;
  if (phase === "lobby" || phase === "draft") {
    return {
      kind: "lobby",
      connected: view.lobby?.connected ?? players.length,
      ready: view.lobby?.ready ?? 0,
      arrivals: players.slice(-6).reverse().map(({name, character, palette}) =>
        ({name, character, palette})),
    };
  }
  if (phase === "brag") {
    const chapter = event.chapter;
    const skipped = event.ranked?.[chapter] === false;
    return {
      kind: "break", skipped, chapter, title: view.chapter.title,
      next: view.world?.[chapter + 1]?.title || "Bring the lights home",
      winner: skipped ? null : event.awards.find(a => a.chapter === chapter && a.playerId),
      rows: skipped ? [] : standings.slice(0, 5),
    };
  }
  if (phase === "awards" || phase === "closed")
    return {kind: "awards", awards: event.awards.filter(a => a.playerId && a.name)};
  return null;
}

const trophy = `<svg viewBox="0 0 32 30" aria-hidden="true" shape-rendering="crispEdges">
  <path fill="#e19242" fill-rule="evenodd" d="M1 4h30v8h-3v3h-5v-3h4V7H5v5h4v3H4v-3H1z"/>
  <path fill="#ffc451" d="M7 1h18v13h-3v3h-4v6h5v3H9v-3h5v-6h-4v-3H7z"/>
  <path fill="#fff0a6" d="M6 1h20v3H6zm3 4h2v7H9z"/>
  <path fill="#ce7535" d="M21 5h3v8h-3zm-7 12h4v2h-4zM7 26h18v3H7z"/>
  <path fill="#814626" d="M15 5h2v3h3v2h-2v3h-4v-3h-2V8h3z"/>
</svg>`;

export function mountBoard(main, drawAvatar, esc) {
  const stage = document.createElement("section");
  stage.className = "trail-stage";
  stage.hidden = true;
  main.append(stage);
  let signature, model, index = 0, lastChange, paused = false;
  const name = text => `<strong class="trail-name" dir="auto">${esc(text)}</strong>`;

  function lobby(m) {
    return `<h1>Bragging Square</h1>
      <div class="trail-counts">
        <div><strong>${m.connected}</strong> Connected</div>
        <div><strong>${m.ready}</strong> Ready</div>
      </div>
      <div class="trail-arrivals">${m.arrivals.length
        ? m.arrivals.map(p => `<div><canvas width="24" height="32" aria-hidden="true"></canvas>${name(p.name)}</div>`).join("")
        : "<span>Waiting for the first neighbors to arrive</span>"}</div>
      <p>Open the game link, finish practice and select “I’m ready”</p>`;
  }

  function standings(m) {
    const winner = m.winner;
    return `<h1>Chapter ${m.chapter + 1} · ${esc(m.title)}</h1>
      ${winner ? `<div class="trail-prize">${trophy}<span>Chapter winner</span>${name(winner.name)}<b>${esc(winner.metric)}</b></div>`
        : `<p class="trail-unranked">${m.skipped ? "Chapter skipped · No rankings" : "No qualifying winner this chapter"}</p>`}
      ${m.rows.length ? `<ol aria-label="Top five chapter scores">${m.rows.map((p,i) =>
        `<li class="${p.id === winner?.playerId ? "trail-won" : ""}"><b>${i+1}</b>${name(p.name)}<b>${esc(p.score)}</b></li>`).join("")}</ol>` : ""}
      <p>Up next · ${esc(m.next)}</p>`;
  }

  function award() {
    const awards = model.awards;
    const current = awards[index];
    const card = stage.querySelector(".trail-award");
    card.innerHTML = current ? `${trophy}<h1>${esc(current.category)}</h1>
      ${name(current.name)}<p>Award ${index+1} of ${awards.length}</p>`
      : "<h1>The trail is complete</h1><p>No prizes were awarded.</p>";
    fitNames();
  }

  function fitNames() {
    for (const el of stage.querySelectorAll(".trail-name")) {
      el.style.fontSize = "";
      el.classList.remove("wrap-name");
      if (!el.clientWidth || el.scrollWidth <= el.clientWidth) continue;
      const size = parseFloat(getComputedStyle(el).fontSize);
      const fit = Math.floor(size * el.clientWidth / el.scrollWidth);
      if (fit >= Math.min(el.closest(".trail-award") ? 40 : 24, size)) {
        el.style.fontSize = fit + "px";
        if (el.scrollWidth <= el.clientWidth) continue;
      }
      el.classList.add("wrap-name");
      const limit = stage.clientHeight * (el.closest(".trail-award") ? .21 : .087);
      let font = Math.min(Math.floor(size), Math.floor(limit / 2.2));
      el.style.fontSize = font + "px";
      while (font > 14 && el.scrollHeight > limit)
        el.style.fontSize = --font + "px";
    }
  }
  new ResizeObserver(fitNames).observe(stage);

  stage.onclick = event => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.value === "pause") {
      paused = !paused;
      button.textContent = paused ? "Resume" : "Pause";
    } else {
      const count = model.awards.length;
      index = (index + Number(button.value) + count) % count;
      award();
    }
    lastChange = performance.now();
  };

  return view => {
    const next = boardModel(view);
    const key = JSON.stringify(next);
    const now = performance.now();
    if (signature === key) {
      if (model?.kind === "awards" && model.awards.length > 1 && !paused && now - lastChange >= 10000) {
        index = (index + 1) % model.awards.length;
        lastChange = now;
        award();
      }
      return;
    }
    signature = key;
    model = next;
    stage.hidden = !model;
    if (!model) {
      stage.replaceChildren();
      return;
    }
    stage.dataset.kind = model.kind;
    const content = model.kind === "lobby" ? lobby(model)
      : model.kind === "break" ? standings(model)
      : `<div class="trail-award" aria-live="polite"></div>${model.awards.length > 1
        ? '<nav aria-label="Award slides"><button value="-1">Previous</button><button value="pause">Pause</button><button value="1">Next</button></nav>' : ""}`;
    stage.innerHTML = `<div class="trail-sign">${content}</div>`;
    if (model.kind === "awards") {
      index = 0;
      paused = false;
      lastChange = now;
      award();
    } else if (model.kind === "lobby") {
      stage.querySelectorAll("canvas").forEach((canvas, i) => {
        const p = model.arrivals[i];
        drawAvatar(canvas.getContext("2d"), 12, 25, p.character, p.palette);
      });
    }
    fitNames();
  };
}
