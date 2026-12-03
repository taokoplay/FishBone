import {
  IconBan, IconBrandAndroid, IconBrandApple, IconBrandUbuntu, IconBrandWechat, IconBrandWindows, IconBrowser,
  IconDeviceDesktop, IconDeviceLaptop, IconDeviceMobile, IconDeviceTablet, IconDeviceWatch, IconPackage, IconPuzzle,
} from '@tabler/icons-react'
import type { ComponentType } from 'react'
import type { ProjectType } from '../../../shared/models'
import { HarmonyOsIcon } from './HarmonyOsIcon'

/**
 * 项目类型 → 图标：新建/编辑项目弹窗与版本抽屉的设备类型共用同一套图标，
 * 避免两处各维护一份映射后图标风格走偏。
 * 空字符串键保留给历史数据的「未设置」状态，界面上不再提供「不指定」选项。
 */
/** 设备图标组件：Tabler 图标与自绘 SVG 共用同一套 props */
type DeviceIcon = ComponentType<{ size?: number; stroke?: number; 'aria-hidden'?: boolean | 'true' | 'false' }>

export const DEVICE_TYPE_ICONS: Record<ProjectType | '', DeviceIcon> = {
  '': IconBan,
  iOS: IconBrandApple,
  iPadOS: IconDeviceTablet,
  'Apple Watch': IconDeviceWatch,
  '安卓 APP': IconBrandAndroid,
  '鸿蒙 APP': HarmonyOsIcon,
  '微信小程序': IconBrandWechat,
  'Mac 桌面端': IconDeviceLaptop,
  'Windows 桌面端': IconBrandWindows,
  Linux: IconBrandUbuntu,
  '安卓桌面端': IconDeviceDesktop,
  Web: IconBrowser,
  Skills: IconPuzzle,
  SDK: IconPackage,
}
