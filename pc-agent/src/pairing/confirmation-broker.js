import readline from 'node:readline';

/**
 * One pending "allow this phone?" question, answerable from either the terminal or the
 * agent's local web page — whichever the user uses first.
 */
export class ConfirmationBroker {
  constructor({ interactive, input = process.stdin, output = process.stdout }) {
    this.interactive = interactive;
    this.input = input;
    this.output = output;
    this.pending = null;
  }

  get current() {
    return this.pending?.request ?? null;
  }

  ask(request) {
    this.cancel();
    return new Promise((resolve) => {
      let rl = null;
      const settle = (approved) => {
        if (!this.pending || this.pending.resolve !== settle) return;
        this.pending = null;
        rl?.close();
        resolve(approved);
      };
      this.pending = { request, resolve: settle };

      if (this.interactive) {
        rl = readline.createInterface({ input: this.input, output: this.output });
        rl.question(
          `\n  Allow "${request.deviceName}" to pair with this PC?\n  Verification number on the phone must be: ${request.verificationCode}\n  Type y to allow, n to reject: `,
          (answer) => settle(/^y(es)?$/i.test(answer.trim())),
        );
      }
    });
  }

  /** Answer from the local web UI. Returns false if there was nothing pending. */
  answer(approved) {
    if (!this.pending) return false;
    this.pending.resolve(Boolean(approved));
    return true;
  }

  cancel() {
    if (this.pending) this.pending.resolve(false);
  }
}
