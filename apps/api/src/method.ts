import type { AnySchema } from 'ajv';
import { compileSchema, type ApprovedContracts } from '../../../packages/sdk/src/contracts.ts';
import { schemaType } from '../../../packages/sdk/src/schema.ts';

type Parameter = { name: string; in: 'path' | 'query' | 'header'; required?: boolean; schema: AnySchema };
type Ref = { $ref: string };
type Header = { schema?: { const?: string } };
type JsonContent = { content?: { 'application/json'?: { schema: AnySchema }; 'image/png'?: { schema: AnySchema }; 'application/xml'?: { schema: AnySchema } }; headers?: Record<string, Ref | Header> };

export function operationMethod(contracts: ApprovedContracts, id: string) {
  const mapped = contracts.operations.get(id);
  if (!mapped) throw new Error(`Unknown approved operation ${id}.`);

  const raw = mapped.operation;
  const refs = contracts.components.parameters as Record<string, Parameter>;
  const parameters = ((raw.parameters ?? []) as (Parameter | Ref)[]).map((parameter) => {
    if (!('$ref' in parameter)) return parameter;
    const name = /^#\/components\/parameters\/([A-Za-z][A-Za-z0-9]*)$/.exec(parameter.$ref)?.[1];
    if (!name || !Object.hasOwn(refs, name)) throw new Error(`Unknown approved parameter ${parameter.$ref}.`);
    return refs[name];
  });
  const successful = Object.entries(raw.responses as Record<string, JsonContent>).find(([code]) => /^2\d\d$/.test(code));
  if (!successful) throw new Error(`Missing success response for ${id}.`);
  const [status, response] = successful;
  const headerDefinitions = contracts.components.headers as Record<string, Header>;
  const responseHeaders = Object.fromEntries(Object.entries(response.headers ?? {}).flatMap(([name, header]) => {
    const reference = '$ref' in header ? /^#\/components\/headers\/([A-Za-z][A-Za-z0-9]*)$/.exec(header.$ref)?.[1] : undefined;
    const definition = '$ref' in header ? (reference ? headerDefinitions[reference] : undefined) : header;
    const value = definition?.schema?.const;
    return typeof value === 'string' ? [[name, value]] : [];
  }));

  const request = raw.requestBody as (JsonContent & { required?: boolean }) | undefined;
  const body = request?.content?.['application/json']?.schema;
  const pngBody = Boolean(request?.content?.['image/png']);
  const xmlBody = Boolean(request?.content?.['application/xml']);
  const result = response.content?.['application/json']?.schema;
  const parameterTypes = (where: Parameter['in']) => new Map(parameters.filter(({ in: location }) => location === where)
    .map(({ name, schema }) => [name, schemaType(contracts.components, schema)]));
  const parameterChecks = (['path', 'query', 'header'] as const).map((location) => {
    const fields = parameters.filter((parameter) => parameter.in === location);
    return { location, validate: compileSchema(contracts.bundle({
      type: 'object', additionalProperties: false, required: fields.filter((parameter) => parameter.required).map((parameter) => parameter.name),
      properties: Object.fromEntries(fields.map((parameter) => [parameter.name, parameter.schema])),
    })) };
  });

  return {
    ...mapped, parameters, parameterChecks, queryTypes: parameterTypes('query'), headerTypes: parameterTypes('header'), status: Number(status), responseHeaders,
    requiredBody: Boolean(request?.required && (body !== undefined || pngBody || xmlBody)),
    pngBody,
    xmlBody,
    validateBody: body === undefined ? undefined : compileSchema(contracts.bundle(body)),
    validateResult: result === undefined ? undefined : compileSchema(contracts.bundle(result)),
  };
}

export type ContractMethod = ReturnType<typeof operationMethod>;
