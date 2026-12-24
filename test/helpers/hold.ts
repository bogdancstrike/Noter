/**
 * Holds a request open, so a test decides what happens while it is under
 * way: the races of saving, drafts, renames and closing.
 */
import { backend } from "../fakes/backend";

/**
 * Every request `name` waits until `release`, then is answered by `answer`
 * (the real back end unless given), with what it was sent. Never released:
 * a request that is never answered.
 */
export function hold(name: string, answer: (params: any) => unknown = (params) => backend.real(name, params)): { release(): void } {
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  backend.on(name, async (params) => {
    await gate;
    return answer(params);
  });
  return { release: () => release() };
}
