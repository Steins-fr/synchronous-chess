import { Component, input } from '@angular/core';
import { TranslatableText } from '@app/types/translatable-text.type';
import { TranslocoDirective, TranslocoPipe } from '@jsverse/transloco';

/** The notebook of the local player: its contacts, its healings and what it read of its device, on its page only */
@Component({
    selector: 'app-infection-notebook',
    templateUrl: './infection-notebook.component.html',
    imports: [TranslocoDirective, TranslocoPipe],
})
export class InfectionNotebookComponent {
    /** The latest first */
    public readonly lines = input.required<ReadonlyArray<TranslatableText>>();
}
