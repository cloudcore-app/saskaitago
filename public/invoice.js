const saveButton = document.querySelector(".save-pdf-button");
const printButton = document.querySelector(".print-button");
const saveStatus = document.querySelector("#saveStatus");
// The toolbar speaks the interface language (set by the server); the invoice below it stays Lithuanian.
const words =
  document.body.dataset.uiLanguage === "en"
    ? { preparing: "Preparing PDF…", saved: "PDF saved", canceled: "Save canceled", failed: "Could not save PDF" }
    : { preparing: "Ruošiamas PDF…", saved: "PDF išsaugotas", canceled: "Išsaugojimas atšauktas", failed: "Nepavyko išsaugoti PDF" };

async function saveInvoicePdf() {
  saveButton.disabled = true;
  saveStatus.textContent = words.preparing;
  try {
    if (!window.saskaitago?.saveInvoicePdf) {
      saveStatus.textContent = "";
      window.print();
      return;
    }
    const { invoiceId, outputDirectory } = document.body.dataset;
    const result = await window.saskaitago.saveInvoicePdf(invoiceId, outputDirectory || "");
    saveStatus.textContent = result?.saved ? words.saved : result?.canceled ? words.canceled : "";
  } catch (error) {
    saveStatus.textContent =
      String(error?.message || "").replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, "") || words.failed;
  } finally {
    saveButton.disabled = false;
  }
}

saveButton?.addEventListener("click", saveInvoicePdf);
printButton?.addEventListener("click", () => window.print());
