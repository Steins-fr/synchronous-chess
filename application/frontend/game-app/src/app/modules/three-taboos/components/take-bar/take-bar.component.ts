import { Component, computed, input, linkedSignal, output, Signal, WritableSignal } from '@angular/core';
import { disabled, form, max, min, required, submit, validate } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { touchedError } from '@app/modules/form/field-error';
import { StakeFieldComponent } from '@app/modules/form/stake-field/stake-field.component';
import { TranslationScope } from '@app/services/language/enums/translation-scope.enum';
import { scopedKey } from '@app/services/language/scoped-key';
import { TranslatableText } from '@app/types/translatable-text.type';
import { TranslocoDirective, TranslocoPipe } from '@jsverse/transloco';
import { marker } from '@jsverse/transloco-keys-manager/marker';
import { Trunk } from '../../classes/rules/attack';
import { TrunkView } from '../../helpers/turn-view';

/** What a click adds to the amount typed, in millions */
const QUICK_AMOUNTS: ReadonlyArray<number> = [1, 5, 10, 50];

/** The money the attacker takes */
export interface Taking {
    readonly trunk: Trunk;
    /** In millions */
    readonly amount: number;
}

const key = (text: string): string => scopedKey(TranslationScope.TABOO, text);

/**
 * What the attacker takes from the trunks open: the trunk, the one opened last by default, and the amount, typed or added by
 * clicks. The amount starts again once some money was taken
 */
@Component({
    selector: 'app-take-bar',
    templateUrl: './take-bar.component.html',
    imports: [MatButtonModule, StakeFieldComponent, TranslocoDirective, TranslocoPipe],
    host: { class: 'flex w-full flex-col items-center gap-2' },
})
export class TakeBarComponent {
    /** Both trunks, in their order */
    public readonly trunks = input.required<ReadonlyArray<Readonly<TrunkView>>>();
    /** The trunks open, in the order they were opened */
    public readonly opened = input.required<ReadonlyArray<Trunk>>();
    public readonly canAct = input<boolean>(false);
    public readonly take = output<Taking>();

    protected readonly quickAmounts: ReadonlyArray<number> = QUICK_AMOUNTS;
    /** The trunk taken from: another one opened, or this one closed, picks the last one opened */
    protected readonly picked: WritableSignal<Trunk | null> = linkedSignal<ReadonlyArray<Trunk>, Trunk | null>({
        source: this.opened,
        computation: (opened: ReadonlyArray<Trunk>, previous?: { source: ReadonlyArray<Trunk>; value: Trunk | null }): Trunk | null =>
            previous?.source.join() === opened.join() ? previous.value : opened.at(-1) ?? null,
    });
    /** The money left in it, null until its split is revealed */
    protected readonly held: Signal<number | null> = computed((): number | null => this.trunks().find(({ trunk }: TrunkView) => trunk === this.picked())?.amount ?? null);
    protected readonly left: Signal<number> = computed((): number => this.held() ?? 0);

    /** The amount typed for a trunk is none of the other one: it is kept while the former take comes back from the chain */
    private readonly model: WritableSignal<Readonly<{ amount: number | null }>> = linkedSignal({ source: this.picked, computation: () => ({ amount: null }) });
    protected readonly takeForm = form(this.model, (path) => {
        disabled(path, { when: () => this.picked() === null || this.left() === 0 });
        required(path.amount, { message: key(marker('take.required', undefined, 'taboo')) });
        min(path.amount, 1, { message: key(marker('take.min', undefined, 'taboo')) });
        max(path.amount, () => this.left(), { message: key(marker('take.max', undefined, 'taboo')) });
        validate(path.amount, ({ value }) => Number.isInteger(value()) ? undefined : { kind: 'integer', message: key(marker('take.integer', undefined, 'taboo')) });
    }, { name: 'taboo-take' });
    /** A take was asked without its amount: the field left empty otherwise, as after each take, is no error */
    private readonly missing: WritableSignal<boolean> = linkedSignal({ source: this.model, computation: () => false });
    protected readonly error: Signal<TranslatableText | undefined> = computed((): TranslatableText | undefined =>
        this.model().amount !== null || this.missing() ? touchedError(this.takeForm) : undefined);

    /** A click adds to the amount, up to what the trunk holds */
    protected add(amount: number): void {
        this.model.update(({ amount: typed }: Readonly<{ amount: number | null }>) => ({ amount: Math.min(this.left(), (typed ?? 0) + amount) }));
    }

    protected send(): void {
        // Enter in the field sends it too, while an act is on its way
        if (!this.canAct()) {
            return;
        }
        this.missing.set(this.model().amount === null);
        void submit(this.takeForm, { action: () => Promise.resolve(this.taken()) });
    }

    /** The field is empty for the next take, the amount left the same when the chain refused this one */
    private taken(): void {
        const taking: Taking = { trunk: this.picked() as Trunk, amount: this.model().amount as number };
        this.model.set({ amount: null });
        this.takeForm().reset();
        this.take.emit(taking);
    }
}
