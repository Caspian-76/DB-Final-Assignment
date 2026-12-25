<script setup lang="ts">
import { computed } from 'vue'
import {
  enumLabel,
  label,
  schemaOf,
  type Options,
  type Schema,
} from '../contract'
const props = defineProps<{
  field: string
  schema: Schema
  modelValue?: unknown
  required?: boolean
  options: Options
  error?: string
  filter?: boolean
  idPrefix?: string
}>()
const emit = defineEmits<{ 'update:modelValue': [value: string] }>()
const rule = computed(() => schemaOf(props.schema))
const directory = computed(() => {
  if (['departmentId', 'parentId', 'targetDepartmentId'].includes(props.field))
    return props.options.departments
  if (['positionId', 'targetPositionId'].includes(props.field))
    return props.options.positions
  if (['employeeId', 'managerId'].includes(props.field))
    return props.options.employees
  return null
})
const options = computed(() => {
  if (directory.value !== null)
    return directory.value.map((v) => ({
      value: String(v.id),
      label: v.code + ' ' + v.name,
    }))
  if (rule.value.enum)
    return rule.value.enum.map((v) => ({ value: v, label: enumLabel(v) }))
  if (rule.value.type === 'boolean')
    return [
      { value: 'true', label: '是' },
      { value: 'false', label: '否' },
    ]
  return null
})
const editorType = computed(() => {
  if (props.field.toLowerCase().includes('password')) return 'password'
  if (props.field === 'month') return 'month'
  if (rule.value.format === 'date') return 'date'
  if (rule.value.format === 'date-time') return 'datetime-local'
  if (rule.value.type === 'integer' || rule.value.type === 'number')
    return 'number'
  return 'text'
})
const value = computed(() => {
  const raw = String(props.modelValue ?? '')
  if (editorType.value === 'datetime-local' && raw.endsWith('Z'))
    return new Date(Date.parse(raw) + 8 * 3600000).toISOString().slice(0, 16)
  return raw
})
const long = computed(() =>
  [
    'reason',
    'note',
    'comment',
    'result',
    'question',
    'input',
    'adjustmentReason',
  ].includes(props.field),
)
const id = computed(() => `${props.idPrefix || 'form'}-${props.field}`)
function change(e: Event) {
  emit('update:modelValue', (e.target as HTMLInputElement).value)
}
</script>
<template>
  <div class="field" :class="{ wide: long }">
    <label :for="id"
      >{{ label(field) }}
      <span v-if="required" class="required" aria-hidden="true">*</span></label
    >
    <select
      v-if="options"
      :id="id"
      :value="value"
      :required="required"
      :aria-invalid="Boolean(error)"
      :aria-describedby="error ? id + '-error' : undefined"
      @change="change"
    >
      <option value="">
        {{
          filter ? '不限' : directory?.length === 0 ? '暂无可选记录' : '请选择'
        }}
      </option>
      <option
        v-for="choice in options"
        :key="choice.value"
        :value="choice.value"
      >
        {{ choice.label }}
      </option>
      <option
        v-if="value && !options.some((c) => c.value === value)"
        :value="value"
      >
        当前值 {{ value }}
      </option>
    </select>
    <textarea
      v-else-if="long"
      :id="id"
      :value="value"
      :required="required"
      :maxlength="rule.maxLength"
      rows="3"
      :aria-invalid="Boolean(error)"
      :aria-describedby="error ? id + '-error' : undefined"
      @input="change"
    />
    <input
      v-else
      :id="id"
      :type="editorType"
      :value="value"
      :required="required"
      :maxlength="rule.maxLength"
      :minlength="rule.minLength"
      :pattern="rule.pattern"
      :min="rule.minimum"
      :max="rule.maximum"
      :autocomplete="editorType === 'password' ? 'new-password' : undefined"
      :step="rule.type === 'number' ? 'any' : undefined"
      :placeholder="field === 'quarter' ? '2026-Q2' : undefined"
      :aria-invalid="Boolean(error)"
      :aria-describedby="error ? id + '-error' : undefined"
      @input="change"
    />
    <small v-if="editorType === 'datetime-local'">北京时间</small>
    <small v-if="error" :id="id + '-error'" class="field-error">{{
      error
    }}</small>
  </div>
</template>
