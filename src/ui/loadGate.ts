// Lets only ONE asynchronous level load run at a time. While it runs, `busy` is true (input is
// ignored). Each run gets its own token, so a finishing run can only release the gate if it
// still owns it: it can never switch off a different run's "busy" state.

export class LoadGate {
  private owner = 0; // token of the run that holds the gate; 0 = idle
  private next = 1;

  get busy(): boolean {
    return this.owner !== 0;
  }

  /**
   * Runs `fn` if the gate is free and returns true; returns false (without running) if busy.
   * Errors from `fn` propagate to the caller after the gate is released.
   */
  async run(fn: () => Promise<void>): Promise<boolean> {
    if (this.owner !== 0) return false;
    const token = this.next++;
    this.owner = token;
    try {
      await fn();
      return true;
    } finally {
      if (this.owner === token) this.owner = 0;
    }
  }
}
