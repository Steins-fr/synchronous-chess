import { MatchStart } from '@app/modules/game-table/classes/match-start';
import { expect, vi } from 'vitest';

/** The session of a page: its settings, picked by the first player seated */
interface ConfigurableSession<Setup> {
    readonly matchStart: MatchStart<Setup>;
    configure(setup: Readonly<Setup>): void;
}

/** The first player seated picks the settings on its page: every page shows them before anyone gets ready */
export async function configureMatch<Setup>(sessions: Iterable<ConfigurableSession<Setup>>, setup: Readonly<Setup>): Promise<void> {
    const pages: ReadonlyArray<ConfigurableSession<Setup>> = [...sessions];
    const first: ConfigurableSession<Setup> = pages.find((session: ConfigurableSession<Setup>) => session.matchStart.canPick()) as ConfigurableSession<Setup>;

    if (JSON.stringify(first.matchStart.setup()) !== JSON.stringify(setup)) {
        first.configure(setup);
        await vi.waitFor(() => pages.forEach((session: ConfigurableSession<Setup>) => expect(session.matchStart.setup()).toEqual(setup)), { timeout: 10_000 });
    }
}

/** The seated players not ready yet get ready, each one on its page: the match starts with the last one, enough to play */
export function getReady(sessions: Iterable<{ readonly matchStart: MatchStart<unknown> }>): void {
    for (const { matchStart } of sessions) {
        if (matchStart.seated() && !matchStart.isReady()) {
            matchStart.toggle();
        }
    }
}
