import { describe, expect, it } from "vitest";

import { describeSelection, RENDITION_NOUN } from "@/components/inbox/selection-copy";

const base = { reassignable: 0, takeovers: 0, toSelf: true, canPay: true };

describe("describeSelection", () => {
  it("tells a person without payment rights that they can only assign", () => {
    expect(
      describeSelection({ ...base, marked: 0, assignable: 0, payable: 0, canPay: false }),
    ).toBe(
      "Marca la casilla de las solicitudes con las que quieres trabajar. Después podrás asignártelas.",
    );
  });

  it("says which marked rows have no action when only some can be paid", () => {
    expect(describeSelection({ ...base, marked: 3, assignable: 0, payable: 2 })).toBe(
      "De las 3 solicitudes marcadas, 2 están listas para registrar su pago. Las demás no tienen acciones aquí.",
    );
  });

  it("warns that a row with another owner passes to the person who assigns it", () => {
    expect(
      describeSelection({ ...base, marked: 2, assignable: 2, payable: 0, takeovers: 1 }),
    ).toBe(
      "Las 2 solicitudes marcadas se pueden asignar a ti. Una de ellas ya tiene otro responsable: al asignártela, pasará a tu cargo.",
    );
  });

  it("points to «Asignar / reasignar» when only a change of owner applies", () => {
    expect(
      describeSelection({ ...base, marked: 1, assignable: 0, payable: 0, reassignable: 1 }),
    ).toBe("Puedes cambiar el responsable de la solicitud marcada con «Asignar / reasignar».");
  });

  it("uses neutral wording for a Manager, who assigns to others too", () => {
    expect(
      describeSelection({ ...base, toSelf: false, marked: 2, assignable: 2, payable: 0 }),
    ).toBe("Las 2 solicitudes marcadas se pueden asignar.");
  });

  it("names the rows of each inbox, so renditions read as renditions", () => {
    expect(
      describeSelection({ ...base, canPay: false, marked: 0, assignable: 0, payable: 0, noun: RENDITION_NOUN }),
    ).toBe("Marca la casilla de las rendiciones con las que quieres trabajar. Después podrás asignártelas.");
    expect(
      describeSelection({ ...base, canPay: false, marked: 3, assignable: 3, payable: 0, noun: RENDITION_NOUN }),
    ).toBe("Las 3 rendiciones marcadas se pueden asignar a ti.");
  });
});
