import { Component, input } from '@angular/core';
import { TranslocoDirective, TranslocoPipe } from '@jsverse/transloco';
import { TabooState, TabooView } from '../../helpers/turn-view';

/**
 * A taboo on the table: a paper card, its number and what it forbids, whom it binds, and what every page knows of it: broken
 * without alarm while the attack goes on, stamped once the envelope is open. The one the local player made true holds a
 * small seal of wax, on its page only
 */
@Component({
    selector: 'app-taboo-card',
    templateUrl: './taboo-card.component.html',
    styleUrl: './taboo-card.component.scss',
    imports: [TranslocoDirective, TranslocoPipe],
    host: {
        class: 'relative flex min-h-13 items-center gap-2 rounded-md bg-app-card-face py-1.5 pr-3 pl-2 text-app-card-ink shadow-md @3xl:min-h-32 @3xl:flex-col @3xl:justify-center @3xl:px-3 @3xl:text-center',
        '[class.broken]': 'view().state === states.BROKEN',
        '[class.true]': 'view().state === states.TRUE',
        '[class.dummy]': 'view().state === states.DUMMY',
        '[attr.data-state]': 'view().state',
    },
})
export class TabooCardComponent {
    /** Its number on the card, from 1 */
    public readonly number = input.required<number>();
    public readonly view = input.required<Readonly<TabooView>>();

    protected readonly states = TabooState;
}
