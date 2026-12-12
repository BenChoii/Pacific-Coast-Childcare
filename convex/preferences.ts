import { mutation, query } from './_generated/server'
import { ConvexError, v } from 'convex/values'
import { getAuthUserId } from '@convex-dev/auth/server'
import { requireFacility } from './lib'

export const get = query({args:{},handler:async ctx => {
  const uid = await getAuthUserId(ctx)
  const user = uid ? await ctx.db.get(uid) : null
  const notify=user?.preferences?.notify||{}
  return {density:user?.preferences?.density || 'comfortable',textSize:user?.preferences?.textSize || 'standard',
    notify:{announcements:notify.announcements!==false,messages:notify.messages!==false,calendar:notify.calendar!==false,photos:notify.photos!==false,updates:notify.updates!==false,invoices:notify.invoices!==false}}
}})
export const save = mutation({args:{density:v.union(v.literal('comfortable'),v.literal('compact')),textSize:v.union(v.literal('standard'),v.literal('large'))},handler:async (ctx,args)=>{
  const {userId,user} = await requireFacility(ctx)
  await ctx.db.patch(userId,{preferences:{...(user.preferences||{}),...args}})
}})
// Which family notifications are also emailed. Everything stays in the app's notification bell either way.
export const setNotify = mutation({args:{announcements:v.boolean(),messages:v.boolean(),calendar:v.boolean(),photos:v.boolean(),updates:v.boolean(),invoices:v.boolean()},handler:async (ctx,args)=>{
  const {userId,user} = await requireFacility(ctx)
  await ctx.db.patch(userId,{preferences:{...(user.preferences||{}),notify:args}})
}})
export const setDailySummary = mutation({args:{enabled:v.boolean()},handler:async(ctx,{enabled})=>{
  const {user,facilityId} = await requireFacility(ctx)
  if(user.role!=='admin') throw new ConvexError('Only a director can change family emails.')
  await ctx.db.patch(facilityId,{dailySummaryEmail:enabled})
}})
export const setOwnerEmailMode = mutation({args:{mode:v.union(v.literal('all'),v.literal('important'),v.literal('off'))},handler:async(ctx,{mode})=>{
  const {user,facilityId,facility} = await requireFacility(ctx)
  if(user.role!=='admin' || facility.ownerUserId!==user._id) throw new ConvexError('Only the daycare owner can change owner email delivery.')
  await ctx.db.patch(facilityId,{ownerEmailMode:mode})
}})
export const setTimezone=mutation({args:{timezone:v.string()},handler:async(ctx,{timezone})=>{
  const {user,facilityId}=await requireFacility(ctx)
  if(user.role!=='admin') throw new ConvexError('Only a director can change the daycare timezone.')
  try {new Intl.DateTimeFormat('en-CA',{timeZone:timezone}).format(new Date())} catch {throw new ConvexError('Choose a valid timezone.')}
  await ctx.db.patch(facilityId,{timezone})
}})
