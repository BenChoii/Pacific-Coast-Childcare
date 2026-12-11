import { cronJobs } from 'convex/server'
import { internal } from './_generated/api'

const crons = cronJobs()

// Tuition auto-invoicing: on the 1st at 9:00 PT (16:00 UTC) generate each
// family's monthly invoice (tuition + plans + unbilled extras) for every
// facility that has autoInvoice enabled.
crons.monthly('generate tuition invoices', { day: 1, hourUTC: 16, minuteUTC: 0 }, internal.invoices.generateMonthly, {})

crons.interval('recover interrupted owner alerts', {minutes:5}, internal.notifications.recoverInterrupted, {})
crons.interval('recover interrupted family plan emails', {minutes:5}, internal.familyNotifications.recoverInterrupted, {})
crons.interval('recover interrupted announcement emails', {minutes:5}, internal.announcements.recoverInterrupted, {})
crons.interval('recover interrupted invitation emails', {minutes:5}, internal.inviteEmails.recoverInterrupted, {})

crons.interval('recover interrupted family notification emails', {minutes:5}, internal.familyNotify.recoverInterrupted, {})
// Hourly checks; each one acts only when it is the right local hour for that daycare.
crons.cron('family event reminders', '5 * * * *', internal.familyNotify.sendEventReminders, {})
crons.cron('family daily summaries', '10 * * * *', internal.familyNotify.sendDailySummaries, {})

export default crons
