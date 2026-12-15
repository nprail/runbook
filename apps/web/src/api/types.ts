import type { z } from 'zod'
import type * as C from '@runbook/contract'

export type User = z.infer<typeof C.User>
export type Settings = z.infer<typeof C.Settings>
export type Role = z.infer<typeof C.Role>
export type Template = z.infer<typeof C.Template>
export type TemplateItem = z.infer<typeof C.TemplateItem>
export type TemplateItemInput = z.input<typeof C.TemplateItemInput>
export type RoleTemplates = z.infer<typeof C.RoleTemplates>
export type Service = z.infer<typeof C.Service>
export type ScheduleRule = z.infer<typeof C.ScheduleRule>
export type Run = z.infer<typeof C.Run>
export type Tip = z.infer<typeof C.Tip>
export type Report = z.infer<typeof C.Report>
export type Training = z.infer<typeof C.Training>
export type Device = z.infer<typeof C.Device>
export type RoleLink = z.infer<typeof C.RoleLink>
export type Station = z.infer<typeof C.Station>
export type RunnerCurrent = z.infer<typeof C.RunnerCurrent>
export type RunnerItem = z.infer<typeof C.RunnerItem>
export type DashboardLive = z.infer<typeof C.DashboardLive>
export type DashboardRole = z.infer<typeof C.DashboardRole>
export type AttentionItem = z.infer<typeof C.AttentionItem>
export type Recap = z.infer<typeof C.Recap>
export type RealtimeEvent = z.infer<typeof C.RealtimeEvent>
export type Phase = C.Phase
export type Trends = z.infer<typeof C.Trends>
