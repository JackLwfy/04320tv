/** Only active foreground playback counts towards the timeout budget. */
export class LivePlaybackGuard {
  private lastTime = 0;
  private started = false;
  private recovered = false;
  private failed = false;

  constructor(private lastProgressAt: number, private startupMs = 8000) {}

  tick(sample: { time: number; paused: boolean; hidden: boolean; blocked: boolean }, now: number): 'recover' | 'fail' | null {
    if (this.failed) return null;
    if (sample.paused || sample.hidden || sample.blocked) {
      this.lastProgressAt = now;
      this.lastTime = sample.time;
      return null;
    }
    if (Math.abs(sample.time - this.lastTime) > 0.05) {
      this.started = true;
      this.lastTime = sample.time;
      this.lastProgressAt = now;
      return null;
    }
    if (now - this.lastProgressAt < (this.started ? 8000 : this.startupMs)) return null;
    if (this.started && !this.recovered) {
      this.recovered = true;
      this.lastProgressAt = now;
      return 'recover';
    }
    this.failed = true;
    return 'fail';
  }
}
