type Timer = { id: number; at: number; fn: () => void; every?: number };

export function createFakeClock(start = 0) {
  let t = start;
  let nextId = 1;
  let timers: Timer[] = [];
  const add = (fn: () => void, ms: number, every?: number) => {
    const id = nextId++;
    timers.push({ id, at: t + ms, fn, every });
    return id;
  };
  return {
    now: () => t,
    setTimeout: (fn: () => void, ms: number) => add(fn, ms),
    setInterval: (fn: () => void, ms: number) => add(fn, ms, ms),
    clearTimeout: (id: number) => { timers = timers.filter((x) => x.id !== id); },
    clearInterval: (id: number) => { timers = timers.filter((x) => x.id !== id); },
    advance(ms: number) {
      const end = t + ms;
      for (;;) {
        const due = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0];
        if (!due) break;
        t = due.at;
        if (due.every) due.at += due.every;
        else timers = timers.filter((x) => x !== due);
        due.fn();
      }
      t = end;
    },
  };
}
export type FakeClock = ReturnType<typeof createFakeClock>;
