/** What one row of an inbox is called; both forms take feminine agreement. */
export interface InboxRowNoun {
  one: string;
  many: string;
}

export const REQUEST_NOUN: InboxRowNoun = { one: "solicitud", many: "solicitudes" };
export const RENDITION_NOUN: InboxRowNoun = { one: "rendición", many: "rendiciones" };

/** Most rows one bulk action takes; the backend bulk endpoints accept up to 50. */
export const MAX_SELECTED_ROWS = 50;

/** "1 solicitud", "3 solicitudes". */
export function countRows(count: number, noun: InboxRowNoun = REQUEST_NOUN): string {
  return count === 1 ? `1 ${noun.one}` : `${count} ${noun.many}`;
}

export interface SelectionCounts {
  marked: number;
  /** Marked rows the visible «Asignarme» button takes. */
  assignable: number;
  /** Marked rows «Asignar / reasignar» can move to someone else. */
  reassignable: number;
  payable: number;
  /** Self-assignable rows that already belong to someone else. */
  takeovers: number;
  toSelf: boolean;
  canPay: boolean;
  noun?: InboxRowNoun;
}

/** "La solicitud marcada …" for one row, "Las 3 solicitudes marcadas …" for all of them,
 * "De las 3 solicitudes marcadas, 2 …" for some of them. */
function sentenceFor(
  marked: number,
  matching: number,
  noun: InboxRowNoun,
  verb: { one: string; many: string },
): string {
  if (marked === 1) return `La ${noun.one} marcada ${verb.one}.`;
  if (matching === marked) return `Las ${marked} ${noun.many} marcadas ${verb.many}.`;
  const part = matching === 1 ? `1 ${verb.one}` : `${matching} ${verb.many}`;
  return `De las ${marked} ${noun.many} marcadas, ${part}. Las demás no tienen acciones aquí.`;
}

/**
 * One plain sentence about the selection, so the bar reads without knowing the
 * system: what can be done with the marked rows and which rows each action takes.
 */
export function describeSelection({
  marked,
  assignable,
  reassignable,
  payable,
  takeovers,
  toSelf,
  canPay,
  noun = REQUEST_NOUN,
}: SelectionCounts): string {
  const assignVerb = toSelf ? "asignártelas" : "asignarlas";
  if (marked === 0) {
    return canPay
      ? `Marca la casilla de las ${noun.many} con las que quieres trabajar. Después elige qué hacer con ellas: ${assignVerb} o registrar su pago.`
      : `Marca la casilla de las ${noun.many} con las que quieres trabajar. Después podrás ${assignVerb}.`;
  }
  const assignTo = toSelf ? "asignar a ti" : "asignar";
  const single = marked === 1;
  const assignWords = { one: `se puede ${assignTo}`, many: `se pueden ${assignTo}` };
  const payWords = { one: "está lista para registrar su pago", many: "están listas para registrar su pago" };
  let sentence: string;
  if (assignable > 0 && payable > 0) {
    if (single) {
      sentence = `La ${noun.one} marcada ${assignWords.one} y ${payWords.one}.`;
    } else if (assignable === marked && payable === marked) {
      sentence = `Las ${marked} ${noun.many} marcadas ${assignWords.many} y ${payWords.many}.`;
    } else {
      const assignPart = assignable === 1 ? `1 ${assignWords.one}` : `${assignable} ${assignWords.many}`;
      const payPart = payable === 1 ? `1 ${payWords.one}` : `${payable} ${payWords.many}`;
      sentence = `De las ${marked} ${noun.many} marcadas: ${assignPart} y ${payPart}. Cada botón actúa solo sobre las ${noun.many} que le corresponden.`;
    }
  } else if (payable > 0) {
    sentence = sentenceFor(marked, payable, noun, payWords);
  } else if (assignable > 0) {
    sentence = sentenceFor(marked, assignable, noun, assignWords);
  } else if (reassignable > 0) {
    sentence = single
      ? `Puedes cambiar el responsable de la ${noun.one} marcada con «Asignar / reasignar».`
      : `Puedes cambiar el responsable de las ${noun.many} marcadas con «Asignar / reasignar».`;
  } else {
    sentence = `Las ${noun.many} marcadas ya no tienen acciones disponibles. Quita la selección y vuelve a marcarlas.`;
  }
  if (toSelf && takeovers > 0) {
    sentence +=
      takeovers === 1
        ? single
          ? " Ya tiene otro responsable: al asignártela, pasará a tu cargo."
          : " Una de ellas ya tiene otro responsable: al asignártela, pasará a tu cargo."
        : ` ${takeovers} de ellas ya tienen otro responsable: al asignártelas, pasarán a tu cargo.`;
  }
  return sentence;
}
