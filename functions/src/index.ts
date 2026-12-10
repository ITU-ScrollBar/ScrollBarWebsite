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
