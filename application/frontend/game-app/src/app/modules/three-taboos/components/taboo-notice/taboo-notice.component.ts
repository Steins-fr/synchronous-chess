import { Component, input } from '@angular/core';
import { TranslatableText } from '@app/types/translatable-text.type';
import { TranslocoDirective, TranslocoPipe } from '@jsverse/transloco';
import { TabooView } from '../../helpers/turn-view';

/** What the page reminds of above the chat, while the attack goes on */
export interface ChatNotice {
    readonly taboos: ReadonlyArray<Readonly<TabooView>>;
    /** The time left, null while it does not show */
    readonly clock: TranslatableText | null;
}

/** The taboos on the table and the time left, above the chat lying over the table: what the players write there may break one */
@Component({
    selector: 'app-taboo-notice',
    templateUrl: './taboo-notice.component.html',
    imports: [TranslocoDirective, TranslocoPipe],
    host: { class: 'block shrink-0' },
})
export class TabooNoticeComponent {
    /** Null out of an attack: nothing shows */
    public readonly notice = input.required<Readonly<ChatNotice> | null>();
}
