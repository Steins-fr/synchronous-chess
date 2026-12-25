import { Component, computed, effect, input, linkedSignal, output, Signal, untracked, WritableSignal } from '@angular/core';
import { form, max, min, submit, validate } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { RangeFieldComponent } from '@app/modules/form/range-field/range-field.component';
import { TextFieldComponent } from '@app/modules/form/text-field/text-field.component';
import { BanknotesComponent } from '@app/modules/game-table/components/banknotes/banknotes.component';
import { TranslationScope } from '@app/services/language/enums/translation-scope.enum';
import { scopedKey } from '@app/services/language/scoped-key';
import { TranslatableText } from '@app/types/translatable-text.type';
import { TranslocoDirective, TranslocoPipe } from '@jsverse/transloco';
import { marker } from '@jsverse/transloco-keys-manager/marker';
import { ComposedCard } from '../../classes/game-sessions/three-taboos-session';
import { bindsBoth, CardContext, familyOf, isTaboo, Taboo, TabooFamily, TabooKind, TabooRefusal } from '../../classes/rules/taboo';
import { Truth } from '../../classes/rules/three-taboos-game-state';
import { choicesOf, completed, draftRefusal, drawDraft, firstChoice, KINDS } from '../../helpers/card-draft';
import { familyText, kindText, paramText, refusalText, tabooText } from '../../helpers/taboo-texts.helper';

/** A button of the composer: what it picks, refused or not */
interface ChoiceView<Value> {
    readonly value: Value;
    readonly text: TranslatableText;
    readonly picked: boolean;
    readonly refused: boolean;
}

/** A taboo of the card composed */
interface SlotView {
    readonly text: TranslatableText;
    readonly active: boolean;
    readonly true: boolean;
}

const key = (text: string): string => scopedKey(TranslationScope.TABOO, text);

/** No word is offensive until the lists of the languages are loaded */
const noOffensiveWord = (): boolean => false;

/** A random number under a limit, from 0 */
const below = (limit: number): number => crypto.getRandomValues(new Uint32Array(1))[0] % limit;

/**
 * The defender composes its card: its taboos, a card drawn to start from, the one it makes true, or none, and the split of its
 * money between its trunks. What the rules refuse stays shown, and a click on it tells why. Its time about to run out, the
 * card is sealed as it is
 */
@Component({
    selector: 'app-taboo-composer',
    templateUrl: './taboo-composer.component.html',
    styleUrl: './taboo-composer.component.scss',
    imports: [BanknotesComponent, MatButtonModule, RangeFieldComponent, TextFieldComponent, TranslocoDirective, TranslocoPipe],
    host: { class: 'block w-full max-w-4xl rounded-2xl bg-app-surface-raised p-3 text-app-text shadow-md sm:p-4' },
})
export class TabooComposerComponent {
    public readonly context = input.required<Readonly<CardContext>>();
    /** The taboos of the card */
    public readonly size = input.required<number>();
    /** The families which gave a true taboo already: none of theirs may be true */
    public readonly spent = input<ReadonlyArray<TabooFamily>>([]);
    /** A word the chat would mask */
    public readonly isOffensive = input<(word: string) => boolean>(noOffensiveWord);
    /** The time to compose is about to run out: the card is sealed as it is */
    public readonly closing = input<boolean>(false);
    public readonly seal = output<ComposedCard>();

    protected readonly families: ReadonlyArray<TabooFamily> = [...KINDS.keys()];

    /** The taboos of the card, a single one about a word: its own field holds it */
    private readonly draft: WritableSignal<ReadonlyArray<Taboo>> = linkedSignal((): ReadonlyArray<Taboo> => drawDraft(this.size(), this.context(), below));
    /** The taboo being changed */
    protected readonly active: WritableSignal<number> = linkedSignal({ source: this.size, computation: () => 0 });
    /** The family whose kinds show: the one of the taboo being changed first */
    protected readonly family: WritableSignal<TabooFamily> = linkedSignal((): TabooFamily => familyOf(untracked(this.draft)[this.active()]));
    /** The true taboo, undefined until picked */
    protected readonly truth: WritableSignal<Truth | undefined> = linkedSignal({ source: this.size, computation: (): Truth | undefined => undefined });
    /** Why the last choice was refused, until another taboo or another family shows */
    protected readonly refused: WritableSignal<TranslatableText | null> = linkedSignal({
        source: () => [this.active(), this.family()], computation: (): TranslatableText | null => null,
    });

    private readonly model: WritableSignal<Readonly<{ word: string; left: number }>> = linkedSignal(() => ({ word: '', left: Math.ceil(this.context().money / 2) }));
    protected readonly cardForm = form(this.model, (path) => {
        validate(path.word, ({ value }) => this.wordError(value()));
        min(path.left, 0);
        max(path.left, () => this.context().money);
    }, { name: 'taboo-card' });

    /** The card as it would be sealed, the word written in its taboo */
    private readonly taboos: Signal<ReadonlyArray<Taboo>> = computed((): ReadonlyArray<Taboo> =>
        this.draft().map((taboo: Taboo) => taboo.kind === TabooKind.WORD ? { ...taboo, param: this.model().word.trim() } : taboo));
    protected readonly current: Signal<Taboo> = computed((): Taboo => this.taboos()[this.active()]);

    protected readonly slots: Signal<ReadonlyArray<Readonly<SlotView>>> = computed((): ReadonlyArray<Readonly<SlotView>> =>
        this.taboos().map((taboo: Taboo, index: number): SlotView => ({
            text: tabooText(taboo, (word: string) => word === '' ? '…' : word),
            active: this.active() === index,
            true: this.truth() === index,
        })));
    protected readonly kinds: Signal<ReadonlyArray<Readonly<ChoiceView<TabooKind>>>> = computed((): ReadonlyArray<Readonly<ChoiceView<TabooKind>>> =>
        (KINDS.get(this.family()) as ReadonlyArray<TabooKind>).map((kind: TabooKind) => ({
            value: kind,
            text: kindText(kind),
            picked: this.current().kind === kind,
            refused: typeof firstChoice(kind, this.draft(), this.active(), this.context()) === 'string',
        })));
    /** What the kind of the taboo being changed may be about: none for a word, nor for a kind about nothing */
    protected readonly params: Signal<ReadonlyArray<Readonly<ChoiceView<Taboo>>>> = computed((): ReadonlyArray<Readonly<ChoiceView<Taboo>>> => {
        const { kind, param }: Taboo = this.current();
        const choices: ReadonlyArray<Taboo> = choicesOf(kind);
        return choices.length < 2 ? [] : choices.map((taboo: Taboo) => ({
            value: taboo,
            text: paramText(kind, taboo.param),
            picked: taboo.param === param,
            refused: draftRefusal(taboo, this.draft(), this.active(), this.context()) !== null,
        }));
    });
    protected readonly isWord: Signal<boolean> = computed((): boolean => this.current().kind === TabooKind.WORD);
    protected readonly bindsBoth: Signal<boolean> = computed((): boolean => bindsBoth(this.current()));
    /** The taboos which may be true: a family gives none twice before an out */
    protected readonly truths: Signal<ReadonlyArray<boolean>> = computed((): ReadonlyArray<boolean> =>
        this.draft().map((taboo: Taboo) => !this.spent().includes(familyOf(taboo))));
    protected readonly money: Signal<Readonly<{ left: number; right: number }>> = computed(() => {
        const { left } = this.model();
        return { left, right: this.context().money - left };
    });

    // Its time about to run out, the card leaves as it is: a card missed would cost 100 million
    private readonly closed = effect(() => {
        if (this.closing()) {
            untracked(() => this.sealAsIs());
        }
    });

    protected familyLabel(family: TabooFamily): TranslatableText {
        return familyText(family);
    }

    protected pickKind(kind: TabooKind): void {
        const choice: Taboo | TabooRefusal = firstChoice(kind, this.draft(), this.active(), this.context());
        if (typeof choice === 'string') {
            this.refused.set(refusalText(choice));
        } else if (kind === this.current().kind) {
            this.refused.set(null);
        } else {
            this.replace(choice);
        }
    }

    protected pickParam(taboo: Taboo): void {
        const refusal: TabooRefusal | null = draftRefusal(taboo, this.draft(), this.active(), this.context());
        if (refusal === null) {
            this.replace(taboo);
        } else {
            this.refused.set(refusalText(refusal));
        }
    }

    protected pickTruth(truth: Truth): void {
        const isSpent: boolean = truth !== null && !this.truths()[truth];
        this.refused.set(isSpent ? { key: key(marker('refusal.spent', undefined, 'taboo')) } : null);
        if (!isSpent) {
            this.truth.set(truth);
        }
    }

    protected split(left: number): void {
        this.model.update((model: Readonly<{ word: string; left: number }>) => ({ ...model, left }));
    }

    protected send(): void {
        if (this.cardForm.word().invalid()) {
            // Its field tells why, once its taboo shows
            this.active.set(this.draft().findIndex(({ kind }: Taboo) => kind === TabooKind.WORD));
        } else if (this.truth() === undefined) {
            this.refused.set({ key: key(marker('refusal.truth', undefined, 'taboo')) });
        }
        void submit(this.cardForm, { action: () => Promise.resolve(this.sealPicked()) });
    }

    /** The card once its player picked the true taboo, or none */
    private sealPicked(): void {
        const truth: Truth | undefined = this.truth();
        if (truth !== undefined) {
            this.seal.emit({ taboos: this.taboos(), truth, left: this.model().left });
        }
    }

    private sealAsIs(): void {
        const taboos: ReadonlyArray<Taboo> = this.cardForm.word().valid() ? this.taboos() : completed(this.draft(), this.context());
        const truth: Truth = this.truth() ?? null;
        // The taboo of a word its player did not write was not the one it made true
        this.seal.emit({ taboos, truth: truth !== null && taboos[truth].kind === this.draft()[truth].kind ? truth : null, left: this.model().left });
    }

    private replace(taboo: Taboo): void {
        const index: number = this.active();
        this.draft.update((draft: ReadonlyArray<Taboo>) => draft.map((other: Taboo, at: number) => at === index ? taboo : other));
        this.refused.set(null);
        if (this.truth() === index && !this.truths()[index]) {
            this.truth.set(undefined);
        }
    }

    /** Why the word written can not be a taboo, while the card holds one */
    private wordError(word: string): { kind: string; message: string } | undefined {
        if (!this.draft().some(({ kind }: Taboo) => kind === TabooKind.WORD)) {
            return undefined;
        }
        if (!isTaboo({ kind: TabooKind.WORD, param: word.trim() })) {
            return { kind: 'word', message: key(marker('composer.word.letters', undefined, 'taboo')) };
        }
        return this.isOffensive()(word) ? { kind: 'offensive', message: key(marker('composer.word.offensive', undefined, 'taboo')) } : undefined;
    }
}
