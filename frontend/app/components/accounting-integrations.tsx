"use client";

import { FormEvent, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  createAccountingConnector,
  disconnectAccountingConnector,
  listAccountingConnectors,
  listAccountingRecords,
  listAccountingWritebacks,
  requestAccountingSync,
  resolveAccountingWritebackDuplicate,
  retryAccountingWriteback,
  testAccountingConnector,
  type AccountingConnectorResponse,
  type AccountingProvider,
  type AccountingRecordResponse,
  type AccountingWritebackResponse,
} from "@/lib/api";

export function AccountingIntegrations({ token, organizationId, canManage }: { token: string; organizationId: string; canManage: boolean }) {
  const [connectors, setConnectors] = useState<AccountingConnectorResponse[]>([]);
  const [records, setRecords] = useState<Record<string, AccountingRecordResponse[]>>({});
  const [writebacks, setWritebacks] = useState<Record<string, AccountingWritebackResponse[]>>({});
  const [resolutionNotes, setResolutionNotes] = useState<Record<string, string>>({});
  const [provider, setProvider] = useState<AccountingProvider>("ERPNEXT");
  const [label, setLabel] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [databaseName, setDatabaseName] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [apiSecret, setApiSecret] = useState("");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [refreshToken, setRefreshToken] = useState("");
  const [realmId, setRealmId] = useState("");
  const [tenantId, setTenantId] = useState("");
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let cancelled = false;
    listAccountingConnectors(token, organizationId)
      .then((items) => { if (!cancelled) setConnectors(items); })
      .catch((error: unknown) => { if (!cancelled) toast.error(error instanceof Error ? error.message : "Unable to load integrations"); });
    return () => { cancelled = true; };
  }, [organizationId, token]);

  async function create(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    try {
      const hosted = provider === "QUICKBOOKS" || provider === "XERO";
      const connector = await createAccountingConnector(token, organizationId, {
        provider,
        label,
        baseUrl: hosted ? undefined : baseUrl,
        databaseName: provider === "ODOO" ? databaseName : undefined,
        credentials: provider === "QUICKBOOKS"
          ? { clientId, clientSecret, refreshToken, realmId }
          : provider === "XERO"
            ? { clientId, clientSecret, refreshToken, tenantId }
            : { apiKey, apiSecret: provider === "ERPNEXT" ? apiSecret : undefined },
      });
      setConnectors((current) => [...current, connector]);
      setLabel(""); setBaseUrl(""); setDatabaseName(""); setApiKey(""); setApiSecret(""); setClientId(""); setClientSecret(""); setRefreshToken(""); setRealmId(""); setTenantId("");
      toast.success("Integration saved and first sync queued");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to save integration");
    } finally {
      setPending(false);
    }
  }

  async function refresh() {
    setPending(true);
    try {
      setConnectors(await listAccountingConnectors(token, organizationId));
      toast.success("Integration status refreshed");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to refresh integrations");
    } finally {
      setPending(false);
    }
  }

  async function sync(connector: AccountingConnectorResponse) {
    setPending(true);
    try {
      await requestAccountingSync(token, organizationId, connector.id);
      toast.success(`${connector.label} sync queued`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to queue sync");
    } finally {
      setPending(false);
    }
  }

  async function test(connector: AccountingConnectorResponse) {
    setPending(true);
    try {
      const result = await testAccountingConnector(token, organizationId, connector.id);
      const total = Object.values(result.recordsByType).reduce((sum, count) => sum + count, 0);
      toast.success(`${connector.label} connected · ${total} records readable`);
    } catch (error) { toast.error(error instanceof Error ? error.message : "Connection test failed"); }
    finally { setPending(false); }
  }

  function confirmDisconnect(connector: AccountingConnectorResponse) {
    toast(`Disconnect ${connector.label}?`, { description: "Future syncs and writebacks will stop.", action: { label: "Disconnect", onClick: () => void disconnect(connector) } });
  }

  async function disconnect(connector: AccountingConnectorResponse) {
    setPending(true);
    try {
      await disconnectAccountingConnector(token, organizationId, connector.id);
      setConnectors((current) => current.map((item) => item.id === connector.id ? { ...item, status: "DISABLED", lastError: null } : item));
      toast.success(`${connector.label} disconnected`);
    } catch (error) { toast.error(error instanceof Error ? error.message : "Unable to disconnect integration"); }
    finally { setPending(false); }
  }

  async function inspect(connector: AccountingConnectorResponse) {
    try {
      setRecords((current) => ({ ...current, [connector.id]: [] }));
      const items = await listAccountingRecords(token, organizationId, connector.id);
      setRecords((current) => ({ ...current, [connector.id]: items }));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to load imported records");
    }
  }

  async function inspectWritebacks(connector: AccountingConnectorResponse) {
    try {
      setWritebacks((current) => ({ ...current, [connector.id]: [] }));
      await refreshWritebacks(connector);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to load writebacks");
    }
  }

  async function refreshWritebacks(connector: AccountingConnectorResponse) {
    const items = await listAccountingWritebacks(token, organizationId, connector.id);
    setWritebacks((current) => ({ ...current, [connector.id]: items }));
  }

  async function retry(connector: AccountingConnectorResponse, writeback: AccountingWritebackResponse) {
    setPending(true);
    try {
      await retryAccountingWriteback(token, organizationId, connector.id, writeback.id);
      await refreshWritebacks(connector);
      toast.success("Writeback retry queued");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to retry writeback");
    } finally {
      setPending(false);
    }
  }

  async function resolveDuplicate(connector: AccountingConnectorResponse, writeback: AccountingWritebackResponse) {
    const note = resolutionNotes[writeback.id]?.trim() ?? "";
    if (note.length < 3) {
      toast.error("Add a resolution note of at least 3 characters");
      return;
    }
    setPending(true);
    try {
      await resolveAccountingWritebackDuplicate(token, organizationId, connector.id, writeback.id, note);
      setResolutionNotes((current) => ({ ...current, [writeback.id]: "" }));
      await refreshWritebacks(connector);
      toast.success("Duplicate writeback reviewed");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to resolve duplicate writeback");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="space-y-6" aria-labelledby="integrations-title">
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div><p className="text-xs font-semibold uppercase tracking-[0.2em] text-cyan-700">Workspace settings</p><h3 id="integrations-title" className="mt-2 text-3xl font-semibold">Accounting integrations</h3><p className="mt-2 max-w-2xl text-sm text-slate-600">Connect QuickBooks Online, Xero, Odoo 19, or ERPNext. Credentials and OAuth refresh tokens are encrypted and never returned.</p></div>
        <button type="button" onClick={() => void refresh()} disabled={pending} className="btn-secondary">Refresh status</button>
      </div>

      {canManage ? <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]"><form onSubmit={create} className="grid gap-4 rounded-3xl border border-slate-200 bg-slate-50 p-5 md:grid-cols-2">
        <div className="md:col-span-2"><h4 className="font-semibold">Add a connection</h4><p className="mt-1 text-sm text-slate-500">Credentials are encrypted when saved and never displayed again.</p></div>
        <Select label="Provider" value={provider} onChange={(value) => setProvider(value as AccountingProvider)} options={[{ value: "QUICKBOOKS", label: "QuickBooks Online" }, { value: "XERO", label: "Xero" }, { value: "ERPNEXT", label: "ERPNext" }, { value: "ODOO", label: "Odoo 19" }]} />
        <Input label="Connection label" value={label} onChange={setLabel} placeholder="Finance production" />
        {provider === "QUICKBOOKS" || provider === "XERO" ? null : <Input label="Base URL" type="url" value={baseUrl} onChange={setBaseUrl} placeholder={provider === "ODOO" ? "https://company.odoo.com" : "https://erp.company.com"} />}
        {provider === "ODOO" ? <Input label="Odoo database" value={databaseName} onChange={setDatabaseName} /> : null}
        {provider === "QUICKBOOKS" ? <><Input label="Realm ID" value={realmId} onChange={setRealmId} /><Input label="Client ID" value={clientId} onChange={setClientId} /></> : null}
        {provider === "XERO" ? <><Input label="Tenant ID" value={tenantId} onChange={setTenantId} /><Input label="Client ID" value={clientId} onChange={setClientId} /></> : null}
        {provider === "QUICKBOOKS" || provider === "XERO" ? <><Input label="Client secret" type="password" value={clientSecret} onChange={setClientSecret} autoComplete="new-password" /><Input label="OAuth refresh token" type="password" value={refreshToken} onChange={setRefreshToken} autoComplete="new-password" /></> : <Input label="API key" type="password" value={apiKey} onChange={setApiKey} autoComplete="new-password" />}
        {provider === "ERPNEXT" ? <Input label="API secret" type="password" value={apiSecret} onChange={setApiSecret} autoComplete="new-password" /> : null}
        <button disabled={pending} className="btn md:col-span-2">Save and start first sync</button>
      </form><aside className="rounded-3xl bg-slate-950 p-6 text-white"><p className="text-xs font-semibold uppercase tracking-[0.2em] text-cyan-300">{providerLabel(provider)}</p><h4 className="mt-3 text-xl font-semibold">Bring purchasing evidence into context</h4><p className="mt-3 text-sm leading-6 text-slate-300">{providerDescription(provider)}</p><ul className="mt-5 space-y-3 text-sm text-slate-300"><li>✓ Tenant-scoped records</li><li>✓ Sync status and failures</li><li>✓ No credentials in browser storage</li></ul></aside></div> : <p className="rounded-2xl bg-slate-50 p-4 text-sm text-slate-600">Only workspace owners and admins can add or sync integrations.</p>}

      <div className="rounded-3xl border border-blue-100 bg-blue-50 p-5"><h4 className="font-semibold text-blue-950">Standard evidence mapping</h4><p className="mt-2 text-sm leading-6 text-blue-900">OPES maps providers into vendor, purchase order, purchase receipt, and vendor bill records where supported, while preserving provider IDs for reconciliation.</p></div>
      <div className="rounded-3xl border border-dashed border-slate-300 p-5"><h4 className="font-semibold">Gmail connector</h4><p className="mt-2 text-sm text-slate-600">Direct Gmail OAuth is planned after Google restricted-scope verification. Workspace inbox forwarding remains the supported Gmail intake path today.</p></div>
      <div className="grid gap-4"><div><h4 className="text-lg font-semibold">Connected systems</h4><p className="mt-1 text-sm text-slate-500">Test credentials, sync on demand, inspect mapped records, or disconnect access.</p></div>
        {connectors.length === 0 ? <p className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-600">No accounting integration configured.</p> : null}
        {connectors.map((connector) => {
          const imported = records[connector.id];
          return <article key={connector.id} className="rounded-2xl border border-slate-200 p-5">
            <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between"><div><div className="flex items-center gap-2"><h4 className="font-semibold">{connector.label}</h4><Status value={!connector.lastSyncedAt && connector.status === "ACTIVE" ? "SYNC_QUEUED" : connector.status} /></div><p className="mt-1 break-all text-sm text-slate-600">{providerLabel(connector.provider)} · {connector.baseUrl}</p><p className="mt-1 text-xs text-slate-500">Last synced: {connector.lastSyncedAt ? new Date(connector.lastSyncedAt).toLocaleString() : "Not yet"}</p></div><div className="flex flex-wrap gap-2"><button type="button" disabled={!canManage || pending || connector.status === "DISABLED"} onClick={() => void test(connector)} className="btn-secondary">Test</button><button type="button" disabled={!canManage || pending || connector.status === "DISABLED"} onClick={() => void sync(connector)} className="btn-secondary">Sync now</button><button type="button" onClick={() => void inspect(connector)} className="btn-secondary">Mapped records</button><button type="button" onClick={() => void inspectWritebacks(connector)} className="btn-secondary">Writebacks</button><button type="button" disabled={!canManage || pending || connector.status === "DISABLED"} onClick={() => confirmDisconnect(connector)} className="btn-secondary text-red-700">Disconnect</button></div></div>
            {connector.lastError ? <p className="mt-3 text-sm text-red-700">{connector.lastError}</p> : null}
            {imported ? <p className="mt-3 text-sm text-slate-600">{imported.length} current records · {summarize(imported)}</p> : null}
            {writebacks[connector.id] ? <div className="mt-4 space-y-3 border-t border-slate-200 pt-4">
              <div className="flex items-center justify-between gap-3"><div><h5 className="font-semibold">Settlement writebacks</h5><p className="text-sm text-slate-500">Retry dead letters or review completed duplicates.</p></div><button type="button" disabled={pending} onClick={() => void inspectWritebacks(connector)} className="btn-secondary">Refresh</button></div>
              {writebacks[connector.id].length === 0 ? <p className="rounded-xl border border-dashed border-slate-300 p-4 text-sm text-slate-600">No settlement writebacks recorded.</p> : writebacks[connector.id].map((writeback) => <div key={writeback.id} className={`rounded-xl border p-4 ${writeback.duplicate ? "border-amber-300 bg-amber-50" : "border-slate-200"}`}>
                <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between"><div><p className="font-medium">Bill {writeback.externalBillId}</p><p className="mt-1 break-all text-xs text-slate-500">Payment {writeback.paymentExecutionId}</p><p className="mt-1 text-xs text-slate-500">{writeback.attemptCount} attempt{writeback.attemptCount === 1 ? "" : "s"}{writeback.lastAttemptAt ? ` · last ${new Date(writeback.lastAttemptAt).toLocaleString()}` : ""}</p></div><div className="flex flex-wrap items-center gap-2"><Status value={writeback.status} />{canManage && writeback.status === "FAILED" ? <button type="button" disabled={pending || connector.status === "DISABLED"} onClick={() => void retry(connector, writeback)} className="btn-secondary">Retry</button> : null}</div></div>
                {writeback.failureReason ? <p className="mt-3 text-sm text-red-700">{writeback.failureReason}</p> : null}
                {writeback.providerReference ? <p className="mt-2 break-all text-xs text-slate-500">Provider reference: {writeback.providerReference}</p> : null}
                {writeback.duplicate ? <div className="mt-3 rounded-xl border border-amber-300 bg-white p-3"><p className="text-sm font-medium text-amber-900">This bill has more than one completed writeback.</p><div className="mt-2 flex flex-col gap-2 sm:flex-row"><input value={resolutionNotes[writeback.id] ?? ""} onChange={(event) => setResolutionNotes((current) => ({ ...current, [writeback.id]: event.target.value }))} placeholder="Why is this duplicate acceptable?" className="min-h-10 flex-1 rounded-xl border border-slate-300 px-3 text-sm outline-none focus:ring-2 focus:ring-cyan-500" /><button type="button" disabled={!canManage || pending || (resolutionNotes[writeback.id] ?? "").trim().length < 3} onClick={() => void resolveDuplicate(connector, writeback)} className="btn-secondary">Resolve duplicate</button></div></div> : null}
                {writeback.duplicateResolvedAt ? <p className="mt-3 text-sm text-emerald-800">Duplicate reviewed {new Date(writeback.duplicateResolvedAt).toLocaleString()}{writeback.duplicateResolutionNote ? `: ${writeback.duplicateResolutionNote}` : ""}</p> : null}
                {writeback.attempts.length > 0 ? <details className="mt-3"><summary className="cursor-pointer text-sm text-slate-600">{writeback.attempts.length} recorded attempt{writeback.attempts.length === 1 ? "" : "s"}</summary><ul className="mt-2 space-y-2">{writeback.attempts.map((attempt) => <li key={`${writeback.id}-${attempt.attemptNumber}`} className="rounded-lg bg-slate-50 p-2 text-xs text-slate-600"><span className="font-medium">#{attempt.attemptNumber} {attempt.status.toLowerCase()}</span> · {new Date(attempt.startedAt).toLocaleString()}{attempt.providerReference ? ` · ${attempt.providerReference}` : ""}{attempt.failureReason ? ` · ${attempt.failureReason}` : ""}<span className="mt-1 block break-all text-slate-500">Idempotency key: {attempt.idempotencyKey}</span></li>)}</ul></details> : null}
              </div>)}
            </div> : null}
          </article>;
        })}
      </div>
    </section>
  );
}

function providerLabel(provider: AccountingProvider) { return provider === "QUICKBOOKS" ? "QuickBooks Online" : provider === "XERO" ? "Xero" : provider === "ODOO" ? "Odoo 19" : "ERPNext"; }
function providerDescription(provider: AccountingProvider) { return provider === "QUICKBOOKS" ? "OPES reads vendors, purchase orders, and bills through the QuickBooks Online Accounting API." : provider === "XERO" ? "OPES reads suppliers, purchase orders, receipts, and bills through the Xero Accounting API." : provider === "ODOO" ? "OPES reads vendors, purchase orders, receipts and vendor bills through JSON-2." : "OPES reads suppliers, purchase orders, purchase receipts and purchase invoices through the Frappe REST API."; }
function Input({ label, value, onChange, type = "text", placeholder, autoComplete }: { label: string; value: string; onChange: (value: string) => void; type?: string; placeholder?: string; autoComplete?: string }) {
  return <label className="text-sm font-medium text-slate-700">{label}<input required type={type} value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} autoComplete={autoComplete} className="mt-2 min-h-11 w-full rounded-2xl border border-slate-300 bg-white px-4 outline-none focus:ring-2 focus:ring-cyan-500" /></label>;
}
function Select({ label, value, onChange, options }: { label: string; value: string; onChange: (value: string) => void; options: Array<{ value: string; label: string }> }) { return <label className="text-sm font-medium text-slate-700">{label}<select value={value} onChange={(event) => onChange(event.target.value)} className="mt-2 min-h-11 w-full rounded-2xl border border-slate-300 bg-white px-4">{options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>; }
function Status({ value }: { value: string }) { const tone = value === "ACTIVE" || value === "COMPLETED" ? "bg-emerald-100 text-emerald-800" : value === "FAILED" ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-800"; return <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${tone}`}>{value.replaceAll("_", " ").toLowerCase()}</span>; }
function summarize(records: AccountingRecordResponse[]) { const counts = new Map<string, number>(); for (const record of records) counts.set(record.recordType, (counts.get(record.recordType) ?? 0) + 1); return [...counts].map(([type, count]) => `${count} ${type.replaceAll("_", " ").toLowerCase()}`).join(" · ") || "No imported records"; }
