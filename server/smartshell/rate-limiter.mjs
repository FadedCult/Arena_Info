export class RateLimiter {
  constructor({ maxPerMinute = 18, minIntervalMs = 3200 } = {}) {
    this.maxPerMinute = maxPerMinute;
    this.minIntervalMs = minIntervalMs;
    this.timestamps = [];
    this.queue = Promise.resolve();
    this.lastStartedAt = 0;
  }

  prune(now) {
    this.timestamps = this.timestamps.filter((ts) => now - ts < 60_000);
  }

  schedule(fn) {
    const run = async () => {
      await this.waitForSlot();
      this.timestamps.push(Date.now());
      return fn();
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => {});
    return next;
  }

  async waitForSlot() {
    for (;;) {
      const now = Date.now();
      this.prune(now);
      const intervalWait = Math.max(0, this.lastStartedAt + this.minIntervalMs - now);
      const windowWait = this.timestamps.length >= this.maxPerMinute ? 60_000 - (now - this.timestamps[0]) : 0;
      const wait = Math.max(intervalWait, windowWait);
      if (wait <= 0) {
        this.lastStartedAt = Date.now();
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, Math.min(wait, 5000)));
    }
  }
}
