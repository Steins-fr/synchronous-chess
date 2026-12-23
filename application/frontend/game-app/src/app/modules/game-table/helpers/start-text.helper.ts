import { MatchStart } from '@app/modules/game-table/classes/match-start';
import { TranslatableText } from '@app/types/translatable-text.type';
import { marker } from '@jsverse/transloco-keys-manager/marker';

/** What a table with enough players waits for to start its match, for the local player */
export function startText(start: MatchStart<unknown>): TranslatableText {
    const away: ReadonlyArray<string> = start.awayPlayers();

    if (away.length > 0) {
        return { key: marker('rooms.start.away'), params: { names: away.join(', ') } };
    }
    if (!start.seated() || start.isReady()) {
        return { key: marker('rooms.start.waiting'), params: { names: start.waitingFor().join(', ') } };
    }
    if (start.setup() === null) {
        return { key: marker('rooms.start.prompt') };
    }
    return start.canPick()
        ? { key: marker('rooms.start.pick') }
        : { key: marker('rooms.start.agree'), params: { name: start.players()[0] } };
}
