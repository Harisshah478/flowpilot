import bcrypt from 'bcryptjs';
import { fileURLToPath } from 'node:url';
import { Department, Organization, Project, Task, User, WorkflowDefinition, WorkflowVersion } from './models/index.js';
import { validateWorkflow } from './engine/validator.js';
import type { WfGraph } from './engine/types.js';

export const DEMO_PASSWORD = 'Password123!';

export const procurementGraph = (ids: { manager: string; ceo: string; procurement: string; warehouse: string }): WfGraph => ({
  nodes: [
    { id: 'start', type: 'start', position: { x: 300, y: 0 }, data: { label: 'Quotation verified' } },
    {
      id: 'mgr',
      type: 'approval',
      position: { x: 300, y: 100 },
      data: {
        label: 'Manager approval',
        title: 'Approve quotation from {{document.supplierName}} ({{document.currency}} {{document.totalAmount}})',
        approverType: 'user',
        approverUserId: ids.manager,
        dueHours: 24,
      },
    },
    { id: 'big', type: 'condition', position: { x: 300, y: 220 }, data: { label: 'Over PKR 500,000?', field: 'document.totalAmount', op: '>', value: 500000 } },
    {
      id: 'ceo',
      type: 'approval',
      position: { x: 520, y: 330 },
      data: { label: 'CEO approval', title: 'High-value purchase: {{document.supplierName}} ({{document.currency}} {{document.totalAmount}})', approverType: 'user', approverUserId: ids.ceo, dueHours: 48 },
    },
    { id: 'split', type: 'parallel', position: { x: 300, y: 450 }, data: { label: 'In parallel' } },
    { id: 'po', type: 'task', position: { x: 120, y: 560 }, data: { label: 'Issue PO', title: 'Issue purchase order to {{document.supplierName}}', assigneeType: 'user', assigneeUserId: ids.procurement, dueHours: 48, priority: 'high' } },
    { id: 'space', type: 'task', position: { x: 480, y: 560 }, data: { label: 'Prepare space', title: 'Prepare storage space for delivery from {{document.supplierName}}', assigneeType: 'user', assigneeUserId: ids.warehouse, dueHours: 72 } },
    { id: 'join', type: 'join', position: { x: 300, y: 670 }, data: { label: 'Both done' } },
    { id: 'done-note', type: 'action', position: { x: 300, y: 770 }, data: { label: 'Notify requester', action: 'notify', recipientType: 'initiator', message: 'Procurement completed for {{document.supplierName}}', email: true } },
    { id: 'end', type: 'end', position: { x: 300, y: 870 }, data: { label: 'Completed', outcome: 'completed' } },
    { id: 'rej-note', type: 'action', position: { x: 700, y: 120 }, data: { label: 'Notify rejection', action: 'notify', recipientType: 'initiator', message: 'Quotation from {{document.supplierName}} was rejected', email: true } },
    { id: 'end-rej', type: 'end', position: { x: 700, y: 240 }, data: { label: 'Rejected', outcome: 'rejected' } },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'mgr' },
    { id: 'e2', source: 'mgr', target: 'big', label: 'approved' },
    { id: 'e3', source: 'mgr', target: 'rej-note', label: 'rejected' },
    { id: 'e4', source: 'big', target: 'ceo', label: 'true' },
    { id: 'e5', source: 'big', target: 'split', label: 'false' },
    { id: 'e6', source: 'ceo', target: 'split', label: 'approved' },
    { id: 'e7', source: 'ceo', target: 'rej-note', label: 'rejected' },
    { id: 'e8', source: 'split', target: 'po' },
    { id: 'e9', source: 'split', target: 'space' },
    { id: 'e10', source: 'po', target: 'join' },
    { id: 'e11', source: 'space', target: 'join' },
    { id: 'e12', source: 'join', target: 'done-note' },
    { id: 'e13', source: 'done-note', target: 'end' },
    { id: 'e14', source: 'rej-note', target: 'end-rej' },
  ],
});

export const expenseGraph = (): WfGraph => ({
  nodes: [
    { id: 'start', type: 'start', position: { x: 250, y: 0 }, data: { label: 'Start' } },
    {
      id: 'form',
      type: 'form',
      position: { x: 250, y: 100 },
      data: {
        label: 'Expense details',
        assigneeType: 'initiator',
        fields: [
          { key: 'amount', label: 'Amount (PKR)', type: 'number', required: true },
          { key: 'purpose', label: 'Purpose', type: 'text', required: true },
        ],
      },
    },
    { id: 'appr', type: 'approval', position: { x: 250, y: 210 }, data: { label: 'Manager approval', title: 'Expense claim: PKR {{amount}} for {{purpose}}', approverType: 'manager', dueHours: 24 } },
    { id: 'finance', type: 'condition', position: { x: 250, y: 320 }, data: { label: 'Over PKR 20,000?', field: 'amount', op: '>', value: 20000 } },
    { id: 'fin', type: 'approval', position: { x: 450, y: 420 }, data: { label: 'Finance approval', title: 'Finance check: PKR {{amount}} for {{purpose}}', approverType: 'role', approverRole: 'approver', dueHours: 24 } },
    { id: 'wait', type: 'delay', position: { x: 250, y: 520 }, data: { label: 'Payment batch (1 min demo)', minutes: 1 } },
    { id: 'paid', type: 'action', position: { x: 250, y: 620 }, data: { label: 'Notify paid', action: 'notify', recipientType: 'initiator', message: 'Your expense claim for {{purpose}} has been paid' } },
    { id: 'end', type: 'end', position: { x: 250, y: 720 }, data: { label: 'Paid', outcome: 'completed' } },
    { id: 'end-rej', type: 'end', position: { x: 520, y: 220 }, data: { label: 'Rejected', outcome: 'rejected' } },
  ],
  edges: [
    { id: 'x1', source: 'start', target: 'form' },
    { id: 'x2', source: 'form', target: 'appr' },
    { id: 'x3', source: 'appr', target: 'finance', label: 'approved' },
    { id: 'x4', source: 'appr', target: 'end-rej', label: 'rejected' },
    { id: 'x5', source: 'finance', target: 'fin', label: 'true' },
    { id: 'x6', source: 'finance', target: 'wait', label: 'false' },
    { id: 'x7', source: 'fin', target: 'wait', label: 'approved' },
    { id: 'x8', source: 'fin', target: 'end-rej', label: 'rejected' },
    { id: 'x9', source: 'wait', target: 'paid' },
    { id: 'x10', source: 'paid', target: 'end' },
  ],
});

export async function publish(def: any, userId: any) {
  const v = validateWorkflow(def.draft);
  if (!v.valid) throw new Error(`Seed workflow invalid: ${v.errors.join('; ')}`);
  const version = await WorkflowVersion.create({ orgId: def.orgId, definitionId: def._id, version: 1, nodes: def.draft.nodes, edges: def.draft.edges, publishedBy: userId });
  def.publishedVersionId = version._id;
  def.latestVersion = 1;
  await def.save();
  return version;
}

/** Demo organization based on the proposal's "Lahore warehouse expansion" scenario. */
export async function seedDemo(orgName = 'Al-Noor Traders (Demo)', emailDomain = 'flowpilot.demo') {
  const org = await Organization.create({ name: orgName });
  const dep = async (name: string) => Department.create({ orgId: org._id, name });
  const [mgmt, procurement, warehouse, finance] = await Promise.all([dep('Management'), dep('Procurement'), dep('Warehouse'), dep('Finance')]);
  const hash = await bcrypt.hash(DEMO_PASSWORD, 10);
  const mk = (name: string, local: string, role: any, departmentId: any, managerId?: any) =>
    User.create({ orgId: org._id, name, email: `${local}@${emailDomain}`, passwordHash: hash, role, departmentId, managerId });

  const admin = await mk('Hamza Admin', 'admin', 'admin', mgmt._id);
  const ceo = await mk('Usman Tariq', 'ceo', 'approver', mgmt._id);
  const manager = await mk('Sara Ahmed', 'manager', 'manager', mgmt._id, ceo._id);
  const ali = await mk('Ali Raza', 'ali', 'employee', procurement._id, manager._id);
  const bilal = await mk('Bilal Khan', 'bilal', 'employee', warehouse._id, manager._id);
  const ayesha = await mk('Ayesha Malik', 'finance', 'approver', finance._id, ceo._id);
  await mk('Zainab Auditor', 'auditor', 'auditor', finance._id);
  for (const [d, head] of [
    [mgmt, ceo],
    [procurement, ali],
    [warehouse, bilal],
    [finance, ayesha],
  ] as const) {
    d.headUserId = head._id;
    await d.save();
  }

  const procurementDef = await WorkflowDefinition.create({
    orgId: org._id,
    name: 'Procurement Approval',
    description: 'Verified supplier quotation -> manager approval -> CEO approval above PKR 500,000 -> PO + storage prep in parallel.',
    trigger: 'document_verified',
    triggerDocType: 'quotation',
    draft: procurementGraph({ manager: String(manager._id), ceo: String(ceo._id), procurement: String(ali._id), warehouse: String(bilal._id) }),
    createdBy: admin._id,
  });
  await publish(procurementDef, admin._id);

  const expenseDef = await WorkflowDefinition.create({
    orgId: org._id,
    name: 'Expense Claim',
    description: 'Employee fills a form, manager approves, finance approves above PKR 20,000, then payment after a short delay.',
    trigger: 'manual',
    draft: expenseGraph(),
    createdBy: admin._id,
  });
  await publish(expenseDef, admin._id);

  // An existing project so the dashboard has history on first run
  const day = 86400000;
  const now = Date.now();
  const it = await Project.create({
    orgId: org._id,
    name: 'Office IT Upgrade',
    description: 'Replace old PCs and the office router.',
    ownerId: manager._id,
    memberIds: [manager._id, ali._id, bilal._id],
    startDate: new Date(now - 20 * day),
    endDate: new Date(now + 10 * day),
    milestones: [
      { name: 'Hardware ordered', dueDate: new Date(now - 5 * day), done: true },
      { name: 'Installed', dueDate: new Date(now + 7 * day), done: false },
    ],
  });
  const t = (title: string, status: string, assignee: any, dueOffsetDays: number, extra: Record<string, any> = {}) =>
    Task.create({
      orgId: org._id,
      projectId: it._id,
      title,
      status: status as any,
      assigneeId: assignee._id,
      startDate: new Date(now - 20 * day),
      dueDate: new Date(now + dueOffsetDays * day),
      completedAt: status === 'done' ? new Date(now + Math.min(dueOffsetDays, -1) * day) : undefined,
      createdBy: manager._id,
      ...extra,
    });
  const quotes = await t('Collect 3 quotations for PCs', 'done', ali, -12, { priority: 'high' });
  const order = await t('Place PC order', 'done', ali, -6, { dependsOn: [quotes._id] });
  const router = await t('Configure new router', 'in_progress', bilal, -2, { priority: 'urgent' });
  await t('Install PCs in accounts office', 'todo', bilal, 5, { dependsOn: [order._id, router._id] });
  await t('Dispose of old hardware safely', 'todo', ali, 9, { priority: 'low' });

  return { org, users: { admin, ceo, manager, ali, bilal, ayesha }, workflows: { procurementDef, expenseDef } };
}

// `npm run seed` -> reset and reseed
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { connectDb, disconnectDb } = await import('./db.js');
  const mongoose = (await import('mongoose')).default;
  await connectDb();
  await mongoose.connection.dropDatabase();
  const { org } = await seedDemo();
  console.log(`Seeded "${org.name}". Sign in as admin@flowpilot.demo / ${DEMO_PASSWORD}`);
  await disconnectDb();
}
