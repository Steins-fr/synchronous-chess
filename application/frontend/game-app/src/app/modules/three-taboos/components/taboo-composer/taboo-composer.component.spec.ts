import { ComponentFixture, TestBed } from '@angular/core/testing';
import { textFieldInput } from '@testing/text-field.helper';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ComposedCard } from '../../classes/game-sessions/three-taboos-session';
import { CardContext, Taboo, TabooFamily, TabooKind, TrunkChoice } from '../../classes/rules/taboo';
import { TabooComposerComponent } from './taboo-composer.component';

const CONTEXT: CardContext = { money: 100, attackTime: 120, reduced: false };
/** The card drawn to start from: the first taboo of each of the first families */
const OPEN: Taboo = { kind: TabooKind.OPEN, param: TrunkChoice.LEFT };
const SKIP: Taboo = { kind: TabooKind.SKIP, param: TrunkChoice.LEFT };
const CLOSE: Taboo = { kind: TabooKind.CLOSE, param: null };

const text = (element: Element | null | undefined): string => element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

describe('TabooComposerComponent', () => {
    let fixture: ComponentFixture<TabooComposerComponent>;
    let sealed: ComposedCard[];

    const element = (): HTMLElement => fixture.nativeElement;
    const group = (label: string): HTMLElement => element().querySelector(`fieldset[aria-label="${ label }"]`) as HTMLElement;
    const buttonsOf = (label: string): HTMLButtonElement[] => [...group(label).querySelectorAll('button')];
    const button = (label: string, root: ParentNode = element()): HTMLButtonElement =>
        [...root.querySelectorAll('button')].find((candidate: HTMLButtonElement) => text(candidate) === label) as HTMLButtonElement;
    /** The texts of the buttons of a group a check keeps */
    const texts = (label: string, kept: (button: HTMLButtonElement) => boolean = (): boolean => true): ReadonlyArray<string> => buttonsOf(label).filter(kept).map(text);
    const isPressed = (candidate: HTMLButtonElement): boolean => candidate.getAttribute('aria-pressed') === 'true';
    const isRefused = (candidate: HTMLButtonElement): boolean => candidate.getAttribute('aria-disabled') === 'true';
    /** The taboos of the card, without their number */
    const card = (): ReadonlyArray<string> => buttonsOf('Taboos of your card').map((slot: HTMLButtonElement) => text(slot.querySelector('.leading-tight')));
    /** The numbers of the taboos holding the seal of the true one */
    const waxed = (): ReadonlyArray<number> => buttonsOf('Taboos of your card')
        .flatMap((slot: HTMLButtonElement, index: number) => slot.querySelector('.wax') === null ? [] : [index + 1]);
    const hint = (): string => text(element().querySelector('#hint'));
    const errorOfWord = (): string => text(element().querySelector('mat-error'));

    async function click(target: HTMLButtonElement): Promise<void> {
        target.click();
        await fixture.whenStable();
    }
    const change = (index: number): Promise<void> => click(buttonsOf('Taboos of your card')[index]);
    const pickFamily = (label: string): Promise<void> => click(button(label, group('Families of taboos')));
    const pickKind = (label: string): Promise<void> => click(button(label, group('Taboos of the family')));
    const pickParam = (label: string): Promise<void> => click(button(label, group('What the taboo is about')));
    const pickTruth = (label: string): Promise<void> => click(button(label, group('Which one is true?')));
    const seal = (): Promise<void> => click(button('Seal the card'));

    async function writeWord(word: string): Promise<void> {
        const input: HTMLInputElement = textFieldInput(element(), 'Forbidden word');
        input.value = word;
        input.dispatchEvent(new Event('input'));
        await fixture.whenStable();
    }

    async function composer(inputs: Readonly<Record<string, unknown>> = {}): Promise<void> {
        fixture = TestBed.createComponent(TabooComposerComponent);
        Object.entries({ context: CONTEXT, size: 3, ...inputs }).forEach(([name, value]: [string, unknown]) => fixture.componentRef.setInput(name, value));
        sealed = [];
        fixture.componentInstance.seal.subscribe((composed: ComposedCard) => sealed.push(composed));
        await fixture.whenStable();
    }

    beforeEach(() => {
        // The first of the taboos and of the families is always drawn
        vi.spyOn(crypto, 'getRandomValues').mockImplementation(<T>(values: T): T => values);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    test('should start from a card the rules accept, no taboo true yet', async () => {
        // When
        await composer();

        // Then
        expect(text(element().querySelector('h2'))).toEqual('Your card: 3 taboos, one of them true, or none');
        expect(card()).toEqual(['Open the left trunk', 'End the attack without having opened the left trunk', 'Close a trunk']);
        expect(waxed()).toEqual([]);
        expect(texts('Which one is true?', isPressed)).toEqual([]);
        expect(element().querySelector('#reduced')).toBeNull();
        // The first taboo is the one being changed
        expect(buttonsOf('Taboos of your card').map(isPressed)).toEqual([true, false, false]);
        expect(texts('Families of taboos', isPressed)).toEqual(['Guard']);
        expect(texts('Taboos of the family', isPressed)).toEqual(['Open']);
        expect(texts('What the taboo is about', isPressed)).toEqual(['Left']);
        expect(hint()).toEqual('It binds the attacker only.');
        // Half of the money in each trunk
        expect(text(element().querySelector('#split'))).toContain('Left: 50 million');
        expect(text(element().querySelector('#split'))).toContain('Right: 50 million');
    });

    test('should seal the card composed: its taboos, the true one and the split of the money', async () => {
        // Given
        await composer();

        // When
        await pickKind('Take a lot at once');
        await pickParam('20 million');
        await change(2);
        expect(texts('Families of taboos', isPressed)).toEqual(['Manner']);
        await pickFamily('End');
        await pickKind('Finish early');
        await pickParam('30 s');
        await pickTruth('1');
        await click(button('All left'));

        // Then
        expect(card()).toEqual(['Take more than 20 million at once', 'End the attack without having opened the left trunk', 'Finish within the first 30 seconds']);
        expect(waxed()).toEqual([1]);
        expect(text(element().querySelector('#split'))).toContain('Right: 0 million');

        // When
        await seal();

        // Then
        expect(sealed).toEqual([{ taboos: [{ kind: TabooKind.TAKE_OVER, param: 20 }, SKIP, { kind: TabooKind.EARLY, param: 30 }], truth: 0, left: 100 }]);
    });

    test('should seal a bluff, no taboo being true, all the money on the right', async () => {
        // Given
        await composer();

        // When
        await pickTruth('None, a bluff');
        await click(button('All right'));
        await seal();

        // Then
        expect(texts('Which one is true?', isPressed)).toEqual(['None, a bluff']);
        expect(sealed).toEqual([{ taboos: [OPEN, SKIP, CLOSE], truth: null, left: 0 }]);
    });

    test('should ask for the true taboo before sealing the card', async () => {
        // Given
        await composer();

        // When
        await seal();

        // Then
        expect(hint()).toEqual('Pick the true taboo, or none.');
        expect(sealed).toEqual([]);
    });

    test('should tell why a taboo is refused, the card kept', async () => {
        // Given a card holding both a duty and the end of an attack
        await composer();
        await change(2);
        await pickFamily('Duty');

        // Then its kinds are offered while one of their choices goes with the card
        expect(texts('Taboos of the family', isRefused)).toEqual([]);
        await pickKind('Not open');
        expect(texts('What the taboo is about', isRefused)).toEqual(['Left', 'Either']);

        // When
        await pickParam('Either');

        // Then
        expect(hint()).toEqual('Your card already forbids this, or a part of it.');
        expect(card()[2]).toEqual('End the attack without having opened the right trunk');

        // When the kind picked already is clicked again
        await pickKind('Not open');

        // Then nothing changes, the reason gone
        expect(hint()).toEqual('It binds the attacker only.');
        expect(card()[2]).toEqual('End the attack without having opened the right trunk');

        // When the finish is forbidden twice
        await pickFamily('End');
        await pickKind('Click Finish');
        expect(hint()).toEqual('It binds the attacker only.');
        await change(1);
        await pickFamily('End');
        expect(texts('Taboos of the family', isRefused)).toEqual(['Click Finish', 'Run out of time', 'Finish early']);
        await pickKind('Run out of time');

        // Then
        expect(hint()).toEqual('Finishing and running out of time can not both be taboo: the attack could not end.');
        expect(card()[1]).toEqual('End the attack without having opened the left trunk');

        // When another taboo is changed
        await change(0);

        // Then the reason was not about it
        expect(hint()).toEqual('It binds the attacker only.');
    });

    test('should let a family which gave a true taboo give a false one only', async () => {
        // Given
        await composer({ spent: [TabooFamily.GUARD] });
        expect(texts('Which one is true?', isRefused)).toEqual(['1']);

        // When
        await pickTruth('1');

        // Then
        expect(hint()).toEqual('This family gave you a true taboo already: it may only be false until the next out.');
        expect(waxed()).toEqual([]);

        // When
        await pickTruth('3');

        // Then
        expect(hint()).toEqual('It binds the attacker only.');
        expect(waxed()).toEqual([3]);

        // When the true taboo gives way to one of the family
        await change(2);
        await pickFamily('Guard');
        await pickKind('Take too often');

        // Then no taboo is true
        expect(card()[2]).toEqual('Take money more than 1 time');
        expect(waxed()).toEqual([]);

        // When another taboo of a true one of another family is picked
        await pickTruth('2');
        await change(1);
        await pickParam('Right');

        // Then it stays true
        expect(waxed()).toEqual([2]);
    });

    describe('the taboo of a word', () => {
        test('should take the word of its player, one the chat shows', async () => {
            // Given
            await composer({ isOffensive: (word: string) => word === 'rude' });
            await pickFamily('Words');
            await pickKind('A word');

            // Then
            expect(card()[0]).toEqual('Write the word “…”');
            expect(element().querySelector('#params')).toBeNull();
            expect(hint()).toEqual('It binds both players: you too, in the chat.');

            // When the card is sealed without its word, another taboo being changed
            await pickTruth('1');
            await change(1);
            await seal();

            // Then its field shows, telling why
            expect(buttonsOf('Taboos of your card').map(isPressed)).toEqual([true, false, false]);
            expect(errorOfWord()).toEqual('One word of 3 to 20 letters');
            expect(sealed).toEqual([]);

            // When
            await writeWord('rude');

            // Then
            expect(errorOfWord()).toEqual('The chat hides this word: pick another one');

            // When
            await writeWord(' gold ');
            await seal();

            // Then
            expect(card()[0]).toEqual('Write the word “gold”');
            expect(sealed).toEqual([{ taboos: [{ kind: TabooKind.WORD, param: 'gold' }, SKIP, CLOSE], truth: 0, left: 50 }]);
        });

        test('should find no word offensive until its lists are loaded', async () => {
            // Given
            await composer();
            await pickFamily('Words');
            await pickKind('A word');

            // When
            await writeWord('gold');
            await pickTruth('None, a bluff');
            await seal();

            // Then
            expect(sealed).toHaveLength(1);
        });
    });

    test('should compose a card of 2 taboos after an attack out of time, no guard with a duty', async () => {
        // When
        await composer({ context: { ...CONTEXT, reduced: true }, size: 2 });

        // Then
        expect(text(element().querySelector('#reduced'))).toEqual('Your last attack ran out of time: this card holds 2 taboos only.');
        expect(card()).toEqual(['Open the left trunk', 'Close a trunk']);

        // When
        await change(1);
        await pickFamily('Duty');
        await pickKind('Not open');

        // Then
        expect(hint()).toEqual('On a card of 2 taboos, a guard and a duty do not go together.');
    });

    describe('its time about to run out', () => {
        test('should seal the card as it is, a bluff without a true taboo picked', async () => {
            // Given
            await composer();

            // When
            fixture.componentRef.setInput('closing', true);
            await fixture.whenStable();

            // Then
            expect(sealed).toEqual([{ taboos: [OPEN, SKIP, CLOSE], truth: null, left: 50 }]);
        });

        test('should keep the true taboo picked', async () => {
            // Given
            await composer();
            await pickTruth('2');

            // When
            fixture.componentRef.setInput('closing', true);
            await fixture.whenStable();

            // Then
            expect(sealed.map(({ truth }: ComposedCard) => truth)).toEqual([1]);
        });

        test('should replace a word not written, which was not the one made true', async () => {
            // Given
            await composer();
            await pickFamily('Words');
            await pickKind('A word');
            await pickTruth('1');

            // When
            fixture.componentRef.setInput('closing', true);
            await fixture.whenStable();

            // Then
            expect(sealed).toEqual([{ taboos: [OPEN, SKIP, CLOSE], truth: null, left: 50 }]);
        });
    });
});
