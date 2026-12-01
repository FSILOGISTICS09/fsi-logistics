// Loads Paystack's popup (InlineJS v2) from Paystack and opens a payment that
// our server has already started. The popup is given only an access code: the
// amount and the shipment were fixed by the server, so nothing here can change
// what the customer is charged.

interface PaystackCallbacks {
  onSuccess: (transaction: { reference: string }) => void;
  onCancel: () => void;
  onError: (error: { message: string }) => void;
}

declare global {
  interface Window {
    PaystackPop?: new () => {
      resumeTransaction: (
        accessCode: string,
        callbacks?: Partial<PaystackCallbacks>
      ) => unknown;
    };
  }
}

const PAYSTACK_SCRIPT_URL = "https://js.paystack.co/v2/inline.js";
let scriptLoading: Promise<void> | null = null;

function loadPaystackScript(): Promise<void> {
  if (window.PaystackPop) return Promise.resolve();
  if (scriptLoading) return scriptLoading;

  scriptLoading = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = PAYSTACK_SCRIPT_URL;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      scriptLoading = null; // let a later attempt try again
      reject(new Error("Could not load the Paystack checkout"));
    };
    document.head.appendChild(script);
  });
  return scriptLoading;
}

export async function openPaystackPopup(
  accessCode: string,
  callbacks: PaystackCallbacks
): Promise<void> {
  await loadPaystackScript();
  if (!window.PaystackPop) throw new Error("Paystack checkout is unavailable");
  new window.PaystackPop().resumeTransaction(accessCode, callbacks);
}
