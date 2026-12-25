import { Component } from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { RouterLink } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { bidPokerPath, chatPath, chessPath, contrabandPath, fixedRoulettePath, gardenOfEdenPath, infectionGamePath, minorityGamePath, pokerPath, roulettePath, threeTaboosPath } from '@app/app.routes';

/** The landing page: a card per game, linking to its page */
@Component({
    selector: 'app-home-page',
    templateUrl: './home.page.html',
    imports: [RouterLink, MatIcon, TranslocoDirective],
})
export class HomePage {
    protected readonly chessPath: string = `/${ chessPath }`;
    protected readonly pokerPath: string = `/${ pokerPath }`;
    protected readonly roulettePath: string = `/${ roulettePath }`;
    protected readonly bidPokerPath: string = `/${ bidPokerPath }`;
    protected readonly minorityGamePath: string = `/${ minorityGamePath }`;
    protected readonly contrabandPath: string = `/${ contrabandPath }`;
    protected readonly gardenOfEdenPath: string = `/${ gardenOfEdenPath }`;
    protected readonly fixedRoulettePath: string = `/${ fixedRoulettePath }`;
    protected readonly infectionGamePath: string = `/${ infectionGamePath }`;
    protected readonly threeTaboosPath: string = `/${ threeTaboosPath }`;
    protected readonly chatPath: string = `/${ chatPath }`;
}
