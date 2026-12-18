// Payment provider interfaces. Real providers are DISABLED unless merchant credentials are present
// in the environment. Nothing here simulates a successful payment.
const providers = {
  alif: { label: 'Alif', env: ['ALIF_MERCHANT_ID', 'ALIF_SECRET_KEY'] },
  dushanbe_city: { label: 'Dushanbe City', env: ['DC_MERCHANT_ID', 'DC_SECRET_KEY'] },
};

export const providerConfigured = (id) => !!providers[id] && providers[id].env.every((k) => !!process.env[k]);

export function listProviders() {
  return [
    { id: 'cod', label: 'Cash on delivery', enabled: true },
    ...Object.entries(providers).map(([id, p]) => ({ id, label: p.label, enabled: false, configured: providerConfigured(id), note: 'Online payment is not available until authorized merchant integration is completed.' })),
  ];
}

/** Interface every provider adapter must implement. Intentionally unimplemented. */
export async function createPayment(providerId, _order) {
  if (!providers[providerId]) throw Object.assign(new Error('unknown_provider'), { status: 400 });
  if (!providerConfigured(providerId)) throw Object.assign(new Error('provider_not_configured'), { status: 501 });
  // Adapter must call the provider's official API with merchant credentials and verify callbacks.
  throw Object.assign(new Error('provider_adapter_not_implemented'), { status: 501 });
}
