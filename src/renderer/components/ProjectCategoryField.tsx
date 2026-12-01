import { useId } from 'react'
import { Select } from './common/Select'
import './ProjectCategoryField.css'

interface ProjectCategoryFieldProps {
  value?: string
  categories: readonly (string | undefined)[]
  onChange: (value: string) => void
}

export function ProjectCategoryField({ value = '', categories, onChange }: ProjectCategoryFieldProps) {
  const id = useId()
  const options = [...new Set([...categories, value].filter((item): item is string => !!item))]

  return (
    <div className="field project-category-field">
      <label htmlFor={id}>项目分类</label>
      <Select
        id={id}
        value={value}
        options={[{ value: '', label: '未分类' }, ...options.map(name => ({ value: name, label: name }))]}
        onChange={onChange}
        align="left"
        menuClassName="project-category-menu"
      />
      {options.length === 0 && <span className="hint">可在设置中添加项目分类。</span>}
    </div>
  )
}
