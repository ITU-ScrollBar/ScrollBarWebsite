import * as functions from 'firebase-functions/v2';
import calendarApp from './calendar';
import * as mailservice from './mailservice';
import { adminChangeUserEmail, adminDeleteUser } from './userManagerService';
import { generateShiftPlan } from './shiftPlanning';
import { createTicket, listTickets, setTicketStatus } from './tickets';
import { completeApplication, startApplication } from './applications';
import { cleanupInactiveUsers, cleanupOldShiftsAndEvents, cleanupResolvedTickets } from './dataRetention';

// Export the express app as the `calendar` HTTPS function.
export const calendar = functions.https.onRequest({invoker: "public", region: "europe-west1"}, calendarApp as any);

// MCP server for admins' AI tools, served at /mcp through Hosting. Loaded lazily so the MCP SDK
// does not slow down cold starts of every other function.
export const mcp = functions.https.onRequest({invoker: "public", region: "europe-west1"}, async (req, res) => {
  try {
    (await import('./mcp')).default(req as any, res as any);
  } catch (error) {
    console.error('MCP load error', error);
    res.status(500).send('MCP server unavailable');
  }
});

// Export mail service functions individually so the emulator can detect them.
export const sendEmailInvite = mailservice.sendEmailInvite;
export const sendApplicationInviteEmail = mailservice.sendApplicationInviteEmail;
export const sendRejectedApplicationEmail = mailservice.sendRejectedApplicationEmail;
export const sendTemplateTestEmail = mailservice.sendTemplateTestEmail;
export const sendApplicationSubmittedEmail = mailservice.sendApplicationSubmittedEmail;
export const sendShiftGrabbedConfirmation = mailservice.sendShiftGrabbedConfirmation;
export const sendTicketCreatedEmail = mailservice.sendTicketCreatedEmail;
export const sendLendingRequestCreatedEmail = mailservice.sendLendingRequestCreatedEmail;
export const sendLendingRequestApprovedEmail = mailservice.sendLendingRequestApprovedEmail;
export const sendLendingRequestCommentEmail = mailservice.sendLendingRequestCommentEmail;
export const sendAnonymousFeedbackCreatedEmail = mailservice.sendAnonymousFeedbackCreatedEmail;
export const sendCustomFormReminders = mailservice.sendCustomFormReminders;
export const resetUserMail = adminChangeUserEmail;
export const deleteUserAccount = adminDeleteUser;
export { generateShiftPlan };
export { createTicket };
export { listTickets };
export { setTicketStatus };
export { startApplication };
export { completeApplication };
export { cleanupOldShiftsAndEvents };
export { cleanupInactiveUsers };
export { cleanupResolvedTickets };
