import { Component, input } from '@angular/core';
import { FieldTree, FormField } from '@angular/forms/signals';

/**
 * A number picked along a line of the page, a native range input bound to a field of Signal Forms: its bounds are the ones
 * of the rules of the field (`min`, `max`), one of its values always picked. The page writes the value beside it
 */
@Component({
    selector: 'app-range-field',
    imports: [FormField],
    templateUrl: './range-field.component.html',
    host: { class: 'flex' },
})
export class RangeFieldComponent {
    /** Translated */
    public readonly label = input.required<string>();
    public readonly field = input.required<FieldTree<number>>();
    /** The value as a screen reader tells it, translated */
    public readonly valueText = input.required<string>();
}
