import { RoomParticipant } from './room-participant';

/**
 * The elements of a table running out of the window, or their contents out of their boxes, sideways
 * @param table the selector of the table
 * @param clipped the selector of its elements lying out of it by design, cut by the one holding them
 */
export async function overflowing({ page }: RoomParticipant, table: string, clipped?: string): Promise<string[]> {
    return page.evaluate(([root, cut]: [string, string | undefined]) => {
        const width: number = document.documentElement.clientWidth;
        const elements: Element[] = [...document.querySelectorAll(`${ root }, ${ root } *`)]
            .filter((element: Element) => cut === undefined || element.closest(cut) === null);
        const out: string[] = elements
            .filter((element: Element) => {
                const box: DOMRect = element.getBoundingClientRect();
                // The notch of an outlined field holds its label floated: the label at rest runs over it by design
                const spilling: boolean = getComputedStyle(element).overflowX === 'visible' && element.closest('.mdc-notched-outline') === null
                    && element.clientWidth > 0 && element.scrollWidth > element.clientWidth + 1;
                return box.width > 0 && (box.right > width + 1 || box.left < -1 || spilling);
            })
            .map((element: Element) => `${ element.tagName.toLowerCase() }${ element.id === '' ? '' : '#' + element.id }: ${ (element.textContent ?? '').trim().slice(0, 40) }`);
        return document.documentElement.scrollWidth > width ? ['the page', ...out] : out;
    }, [table, clipped] as [string, string | undefined]);
}
