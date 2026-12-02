import { BadRequestException } from "@nestjs/common";
import { ArrayUtils, TypeUtils } from "@recursyve/nestjs-common";
import {
    AbstractDataTypeConstructor,
    col,
    fn,
    FindAttributeOptions,
    Includeable,
    IncludeOptions,
    literal,
    Op,
    Order,
    OrderItem,
    WhereOptions
} from "sequelize";
import { Model } from "sequelize-typescript";
import { ProjectionAlias, WhereAttributeHashValue } from "sequelize/types/model";
import { Col, Fn, Literal } from "sequelize/types/utils";
import { RuleModel } from "./filter";
import { IncludeWhereModel } from "./models/include.model";

export interface GeoPoint {
    type: "point",
    coordinates: number[];
}

export type PointCoordinate = Literal | Col | number;

export class M extends Model {}

export class SequelizeUtils {
    public static reduceIncludes(includes: Array<IncludeOptions | IncludeOptions[]>, ignoreAttributes = false): Includeable[] {
        let include: IncludeOptions[] = [];
        for (const i of includes) {
            include = this.mergeIncludes(include, i, ignoreAttributes);
        }

        return include;
    }

    public static stripIncludeAttributes(includes: IncludeOptions[] | IncludeOptions): IncludeOptions[] {
        const arr = !includes ? [] : Array.isArray(includes) ? includes : [includes];
        if (!arr.length) {
            return [];
        }

        return arr.map((include) => {
            if (include.separate) {
                return include;
            }

            return {
                ...include,
                ...(include.through != null ? { through: { ...include.through, attributes: [] } } : {}),
                attributes: [],
                include: include.include ? this.stripIncludeAttributes(include.include as IncludeOptions[]) : []
            };
        });
    }

    public static hasGroupOption(group: unknown): boolean {
        if (group == null) {
            return false;
        }
        if (Array.isArray(group)) {
            return group.length > 0;
        }
        return true;
    }

    public static mergeIncludes(a: IncludeOptions | IncludeOptions[] = [], b: IncludeOptions | IncludeOptions[] = [], ignoreAttributes = false) {
        if (!Array.isArray(a)) {
            a = [a];
        }

        if (!Array.isArray(b)) {
            b = [b];
        }

        for (const bChild of b) {
            const aChild = a.find(value => value.model === bChild.model && value.as === bChild.as);
            if (aChild) {
                aChild.include = this.mergeIncludes(
                    (aChild.include as IncludeOptions[]) ?? [],
                    (bChild.include as IncludeOptions[]) ?? [],
                    ignoreAttributes
                );
                if ((aChild.attributes || bChild.attributes) && !ignoreAttributes) {
                    aChild.attributes = this.mergeAttributes(aChild.attributes, bChild.attributes);
                }
                const where = this.mergeWhere(aChild.where, bChild.where);
                if (where) {
                    aChild.where = where;
                }
                const order = this.mergeOrder(aChild.order, bChild.order);
                if (order) {
                    aChild.order = order;
                }
                if (aChild.required || bChild.required) {
                    aChild.required = true;
                }
                if (aChild.separate || bChild.separate) {
                    aChild.separate = true;
                }
                if (bChild.limit) {
                    aChild.limit ??= bChild.limit;
                }
                aChild.paranoid = !(aChild.paranoid === false || bChild.paranoid === false);
                if (TypeUtils.isNotNullOrUndefined(aChild.subQuery) || TypeUtils.isNotNullOrUndefined(bChild.subQuery)) {
                    aChild.subQuery = aChild.subQuery ?? bChild.subQuery;
                }
            } else {
                a.push(bChild);
            }
        }

        return a;
    }

    public static mergeAttributes(a: FindAttributeOptions | undefined, b: FindAttributeOptions | undefined): FindAttributeOptions | undefined {
        type Attr = { exclude?: string[]; include?: (string | ProjectionAlias)[]; };

        if (a instanceof Array && b instanceof Array) {
            if (!a.length && !b.length) {
                return [];
            }
            return ArrayUtils.uniqueValues([...a, ...b, "id"], x => x);
        } else if (a || b) {
            const aAttributes = (a ?? {}) as Attr;
            const bAttributes = (b ?? {}) as Attr;

            if (aAttributes.include && !b) {
                return a;
            }

            if (bAttributes.include && !a) {
                return b;
            }

            if (a instanceof Array) {
                const bAttr = (b ?? {}) as Attr;
                if (bAttr.include?.length) {
                    return ArrayUtils.uniqueValues([...a, ...bAttr.include, "id"], x => x);
                }

                return b ? ArrayUtils.uniqueValues([...a, "id"], x => x) : b;
            }

            if (b instanceof Array) {
                const aAttr = (a ?? {}) as Attr;
                if (aAttr.include?.length) {
                    return ArrayUtils.uniqueValues([...b, ...aAttr.include, "id"], x => x);
                }

                return a ? ArrayUtils.uniqueValues([...b, "id"], x => x) : a;
            }

            const result: Attr = {};
            if (aAttributes.include?.length) {
                result.include = [...aAttributes.include];
            }
            if (bAttributes.include?.length) {
                result.include = [...(result.include ?? []), ...bAttributes.include];
            }

            if (aAttributes.exclude?.length) {
                result.exclude = [...aAttributes.exclude];
            }
            if (bAttributes.exclude?.length) {
                result.exclude = [...(result.exclude ?? []), ...bAttributes.exclude];
            }

            if (result.include) {
                result.include = ArrayUtils.uniqueValues(result.include, x => x);
            }
            if (result.exclude) {
                result.exclude = ArrayUtils.uniqueValues(result.exclude, x => x);
            }

            if (!result.include && !result.exclude) {
                return undefined;
            }

            return result as FindAttributeOptions;
        }
        return undefined;
    }

    public static ensureAttributesValidity(attribute: FindAttributeOptions): FindAttributeOptions {
        if (attribute instanceof Array) {
            if (attribute.find((x) => x === "id")) {
                return attribute;
            }
            return [
                "id",
                ...attribute
            ];
        }

        if (attribute.exclude) {
            return {
                exclude: attribute.exclude.filter((x) => x !== "id")
            };
        }

        return attribute;
    }

    public static mergeWhere(a: WhereOptions | undefined, b: WhereOptions | undefined): WhereOptions | undefined {
        if (!a && !b) {
            return;
        }
        return Object.assign(a ?? {}, b ?? {});
    }

    public static mergeOrder(a: Order | undefined, b: Order | undefined): Order | undefined {
        if (!a && !b) {
            return;
        }
        if (a && !b) {
            return a;
        }
        if (!a && b) {
            return b;
        }

        const res: OrderItem[] = [];
        if (a instanceof Array) {
            res.push(...a);
        } else if (a) {
            res.push(a);
        }
        if (b instanceof Array) {
            res.push(...b);
        } else if (b) {
            res.push(b);
        }
        return res;
    }

    public static generateWhereValue(rule: RuleModel): WhereAttributeHashValue<any> {
        switch (rule.operation) {
            case "equal":
                return rule.value as any;

            case "not_equal":
                return { [Op.ne]: rule.value };

            case "in":
                return { [Op.in]: rule.value as any[] };

            case "not_in":
                return { [Op.notIn]: rule.value as any[] };

            case "less":
                return { [Op.lt]: rule.value as any };

            case "less_or_equal":
                return { [Op.lte]: rule.value as any };

            case "greater":
                return { [Op.gt]: rule.value as any };

            case "greater_or_equal":
                return { [Op.gte]: rule.value as any };

            case "between":
                return { [Op.between]: rule.value as any };

            case "not_between":
                return { [Op.notBetween]: rule.value as any };

            case "is_null":
                return { [Op.eq]: null };

            case "is_not_null":
                return { [Op.ne]: null };

            case "begins_with":
                return { [Op.like]: `${rule.value}%` };

            case "not_begins_with":
                return { [Op.notLike]: `${rule.value}%` };

            case "contains":
                return { [Op.like]: `%${rule.value}%` };

            case "not_contains":
                return { [Op.notLike]: `%${rule.value}%` };

            case "ends_with":
                return { [Op.like]: `%${rule.value}` };

            case "not_ends_with":
                return { [Op.notLike]: `%${rule.value}` };

            case "is_empty":
                return "";

            case "is_not_empty":
                return { [Op.ne]: "" };
        }
    }

    public static getAttributeFullName(attribute: string, path: string) {
        return `$${path}.${attribute}$`;
    }

    public static getLiteralFullName(attribute: string, path: string | string[]) {
        if (typeof path === "string") {
            path = path.split(".");
        }
        return `\`${path.join("->")}\`.\`${attribute}\``;
    }

    public static getAttributeName(attribute: string, path?: string | string[]): string {
        return path?.length ? SequelizeUtils.getLiteralFullName(attribute, path) : attribute;
    }

    public static getAttributeColumn(attribute: string, path?: string | string[]): Literal | Col {
        return path?.length ? literal(SequelizeUtils.getLiteralFullName(attribute, path)) : col(attribute);
    }

    public static getOrderFullName(attribute: string, path: string[]) {
        return `${path.join("->")}.${attribute}`;
    }

    public static getModelSearchableAttributes(model: typeof M): string[] {
        return Object.keys(model.rawAttributes).filter(
            a => !["DATE", "DATEONLY", "VIRTUAL"].some(t => t === (model.rawAttributes[a].type as AbstractDataTypeConstructor).key)
        ).map(x => {
            const attr = model.rawAttributes[x];
            if (!attr) {
                return x;
            }
            return attr.field ? attr.field : x;
        });
    }

    public static getModelSearchableFieldAttributes(model: typeof M, fields: string[]): string[] {
        const attributes = model.rawAttributes;
        return fields
            .filter(x => {
                const attr = attributes[x];
                if (!attr) {
                    return false;
                }

                return !["DATE", "DATEONLY", "VIRTUAL"].some(t => t === (attr.type as AbstractDataTypeConstructor).key);
            }).map(x => {
                const attr = attributes[x];
                if (!attr) {
                    return x;
                }

                return attr.field ? attr.field : x;
            });
    }

    public static reduceModelFromPath(model: M, path: string): M | null {
        const steps = path.split(".");

        let step = steps.shift();
        while (step) {
            if ((model as any)[step] instanceof Array) {
                if (!steps.length) {
                    return (model as any)[step];
                }

                return ((model as any)[step] as Array<any>)
                    .map(x => this.reduceModelFromPath(x, steps.join(".")))
                    .reduce((all: any, current) => {
                        if (current instanceof Array) {
                            return [...all, ...current];
                        }
                        return [...all, current];
                    }, []);
            }

            model = (model as any)[step];
            if (!model) {
                return null;
            }

            step = steps.shift();
        }

        return model;
    }

    public static findColumnFieldName(model: typeof M, name: string): string {
        const field = Object.keys(model.rawAttributes).find((key) => {
            if (key === name) {
                return true;
            }

            return (model.rawAttributes as any)[key]?.field === name;
        });
        return (model.rawAttributes as any)[field as string]?.field ?? name;
    }

    /**
     * Same lookup as findColumnFieldName, without falling back on the given name: returns
     * undefined when the model has no such attribute. Use it for any name coming from a request,
     * since the result ends up inside a raw SQL literal.
     */
    public static findDeclaredColumnFieldName(model: typeof M, name: string): string | undefined {
        const key = Object.keys(model.rawAttributes).find((attribute) => {
            return attribute === name || (model.rawAttributes as any)[attribute]?.field === name;
        });
        if (key === undefined) {
            return undefined;
        }
        return (model.rawAttributes as any)[key]?.field ?? key;
    }

    public static isColumnJson(model: typeof M, name: string): boolean {
        const attr = model.rawAttributes[name] ?? Object.values(model.rawAttributes).find((x) => x.field === name);
        return (attr?.type as AbstractDataTypeConstructor)?.key === "JSON";
    }

    /**
     * Group by literal for a column sent by the client (`column` or `association.column`).
     * Every segment must be a declared association and the last one a declared attribute,
     * otherwise the value would be interpolated as is in the GROUP BY.
     */
    public static getGroupLiteral(model: typeof M, group: string): string {
        const items = group.split(".");
        const column = items.pop() as string;

        let current = model;
        for (const item of items) {
            const association = Object.prototype.hasOwnProperty.call(current.associations ?? {}, item)
                ? current.associations[item]
                : undefined;
            if (!association) {
                throw new BadRequestException("Invalid group by column");
            }
            current = association.target as typeof M;
        }

        const field = SequelizeUtils.findDeclaredColumnFieldName(current, column);
        if (!field) {
            throw new BadRequestException("Invalid group by column");
        }

        return items.length
            ? SequelizeUtils.getLiteralFullName(field, items)
            : `\`${model.name}\`.\`${field}\``;
    }

    /**
     * MySQL stores the longitude in the first coordinate whatever the SRS, and an SRS axis
     * order only applies when importing or exporting WKT/WKB. Every point the library builds
     * goes through here so references and compared columns stay in that single storage order.
     */
    public static getPoint(lat: PointCoordinate, lng: PointCoordinate, srid?: number): Fn {
        const point = fn("Point", lng, lat);
        return srid ? fn("ST_SRID", point, srid) : point;
    }

    public static generateWhereConditions(model: IncludeWhereModel, options?: object): WhereOptions {
        const where = {};
        const keys = [
            ...Object.keys(model),
            ...Object.getOwnPropertySymbols(model)
        ];
        for (const key of keys) {
            if (!model.hasOwnProperty(key)) {
                continue;
            }

            const value = model[key as any](options);
            if (typeof value !== "undefined") {
                (where as any)[key] = value;
            }
        }

        return where;
    }

    public static hasWhereConditions(where: WhereOptions | undefined): where is WhereOptions {
        if (!where) {
            return false;
        }
        return Object.keys(where).length > 0 || Object.getOwnPropertySymbols(where).length > 0;
    }

    public static getAssociatedModel(model: typeof M, path?: string): typeof M {
        if (!path) {
            return model;
        }

        let current = model;
        for (const segment of path.split(".")) {
            const association = current.associations?.[segment];
            if (!association) {
                return current;
            }
            current = association.target as typeof M;
        }
        return current;
    }

    /**
     * Qualify a where hash against an include alias so it can be inlined in
     * COUNT(CASE WHEN ...). Prefer Sequelize's query generator when the model
     * is initialized so field mapping and escaping stay dialect-correct.
     */
    public static whereToSqlCondition(where: WhereOptions, path?: string, model?: typeof M): string {
        if (model?.sequelize) {
            const queryGenerator = (model.sequelize as any).dialect.queryGenerator;
            const associated = this.getAssociatedModel(model, path);
            const alias = path?.length ? path.split(".").join("->") : model.name;
            const prefix = model.sequelize.literal(queryGenerator.quoteIdentifier(alias));
            return queryGenerator.getWhereConditions(where, prefix, associated) ?? "";
        }

        return this.whereToSqlConditionLiteral(where, path, model);
    }

    private static whereToSqlConditionLiteral(where: WhereOptions, path?: string, model?: typeof M): string {
        const keys = [...Object.keys(where as object), ...Object.getOwnPropertySymbols(where as object)];
        const parts: string[] = [];
        for (const key of keys) {
            const value = (where as any)[key];
            const operator = this.getOperatorKey(key);
            if (operator === "and") {
                const items = Array.isArray(value) ? value : [value];
                parts.push(`(${items.map((item: WhereOptions) => this.whereToSqlConditionLiteral(item, path, model)).filter(Boolean).join(" AND ")})`);
                continue;
            }
            if (operator === "or") {
                const items = Array.isArray(value) ? value : [value];
                parts.push(`(${items.map((item: WhereOptions) => this.whereToSqlConditionLiteral(item, path, model)).filter(Boolean).join(" OR ")})`);
                continue;
            }

            const column = this.getQualifiedColumn(String(key), path, model);
            parts.push(this.valueToSqlPredicate(column, value));
        }
        return parts.filter(Boolean).join(" AND ");
    }

    private static getQualifiedColumn(attribute: string, path?: string, model?: typeof M): string {
        const field = model ? this.findColumnFieldName(this.getAssociatedModel(model, path), attribute) : attribute;
        return path?.length ? this.getLiteralFullName(field, path) : `\`${field}\``;
    }

    private static getOperatorKey(op: string | symbol): string {
        if (typeof op === "string") {
            return op;
        }
        return Object.keys(Op).find((key) => (Op as any)[key] === op) ?? "";
    }

    private static valueToSqlPredicate(column: string, value: unknown): string {
        if (value === null) {
            return `${column} IS NULL`;
        }
        if (value instanceof Date || typeof value !== "object") {
            return `${column} = ${this.escapeSqlLiteral(value)}`;
        }
        if (Array.isArray(value)) {
            return `${column} IN (${value.map((item) => this.escapeSqlLiteral(item)).join(", ")})`;
        }

        const operators = [...Object.keys(value as object), ...Object.getOwnPropertySymbols(value as object)];
        return operators
            .map((operator) => this.operatorToSql(column, operator, (value as any)[operator]))
            .filter(Boolean)
            .join(" AND ");
    }

    private static operatorToSql(column: string, op: string | symbol, value: unknown): string {
        switch (this.getOperatorKey(op)) {
            case "eq":
                return value === null ? `${column} IS NULL` : `${column} = ${this.escapeSqlLiteral(value)}`;
            case "ne":
                return value === null ? `${column} IS NOT NULL` : `${column} != ${this.escapeSqlLiteral(value)}`;
            case "not":
                if (value === null) {
                    return `${column} IS NOT NULL`;
                }
                if (value && typeof value === "object" && !Array.isArray(value) && !(value instanceof Date)) {
                    return `NOT (${this.valueToSqlPredicate(column, value)})`;
                }
                return `${column} != ${this.escapeSqlLiteral(value)}`;
            case "is":
                return value === null ? `${column} IS NULL` : `${column} IS ${this.escapeSqlLiteral(value)}`;
            case "gt":
                return `${column} > ${this.escapeSqlLiteral(value)}`;
            case "gte":
                return `${column} >= ${this.escapeSqlLiteral(value)}`;
            case "lt":
                return `${column} < ${this.escapeSqlLiteral(value)}`;
            case "lte":
                return `${column} <= ${this.escapeSqlLiteral(value)}`;
            case "in":
                return `${column} IN (${(value as unknown[]).map((item) => this.escapeSqlLiteral(item)).join(", ")})`;
            case "notIn":
                return `${column} NOT IN (${(value as unknown[]).map((item) => this.escapeSqlLiteral(item)).join(", ")})`;
            case "like":
                return `${column} LIKE ${this.escapeSqlLiteral(value)}`;
            case "notLike":
                return `${column} NOT LIKE ${this.escapeSqlLiteral(value)}`;
            case "between":
                return `${column} BETWEEN ${this.escapeSqlLiteral((value as unknown[])[0])} AND ${this.escapeSqlLiteral((value as unknown[])[1])}`;
            case "notBetween":
                return `${column} NOT BETWEEN ${this.escapeSqlLiteral((value as unknown[])[0])} AND ${this.escapeSqlLiteral((value as unknown[])[1])}`;
            default:
                return `${column} = ${this.escapeSqlLiteral(value)}`;
        }
    }

    private static escapeSqlLiteral(value: unknown): string {
        if (value === null || value === undefined) {
            return "NULL";
        }
        if (typeof value === "number") {
            return Number.isFinite(value) ? String(value) : "NULL";
        }
        if (typeof value === "boolean") {
            return value ? "1" : "0";
        }
        if (typeof value === "bigint") {
            return String(value);
        }
        if (value instanceof Date) {
            return `'${value.toISOString().slice(0, 19).replace("T", " ")}'`;
        }
        return `'${String(value).replace(/\\/g, "\\\\").replace(/'/g, "''")}'`;
    }
}
