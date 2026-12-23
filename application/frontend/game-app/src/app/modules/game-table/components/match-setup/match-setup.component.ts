import { Component, input } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatchStart } from '@app/modules/game-table/classes/match-start';
import { TranslocoDirective } from '@jsverse/transloco';

/**
 * What the players of a table agree on before a match: its settings, the choice fields of the game given as its content,
 * and the button telling the local player is ready, with the count of the players ready
 */
@Component({
    selector: 'app-match-setup',
    imports: [MatButtonModule, MatIcon, TranslocoDirective],
    templateUrl: './match-setup.component.html',
    host: {
        id: 'setup',
        class: 'flex flex-wrap items-end justify-center gap-4',
    },
})
export class MatchSetupComponent {
    public readonly start = input.required<MatchStart<unknown>>();

    /** The second click of a double click is ignored: it would withdraw the player the first one got ready */
    protected toggle(click: MouseEvent): void {
        if (click.detail <= 1) {
            this.start().toggle();
        }
    }
}
