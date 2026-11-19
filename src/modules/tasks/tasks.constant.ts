import type { Category, TaskPriority } from "@/models";

type DefaultCategory = Pick<Category, "id" | "name" | "color" | "description">;

export const DEFAULT_CATEGORIES: DefaultCategory[] = [
  {
    id: "cat-meeting",
    name: "Réunion",
    color: "blue",
    description: "Réunions d'équipe et points de synchro",
  },
  {
    id: "cat-focus",
    name: "Travail concentré",
    color: "purple",
    description: "Blocs de travail sans interruption",
  },
  {
    id: "cat-client",
    name: "Client",
    color: "pink",
    description: "Rendez-vous et appels clients",
  },
  {
    id: "cat-personal",
    name: "Personnel",
    color: "green",
    description: "Pauses, déjeuners, rendez-vous perso",
  },
  {
    id: "cat-sport",
    name: "Sport",
    color: "orange",
    description: "Activité physique",
  },
  {
    id: "cat-leave",
    name: "Congé",
    color: "cyan",
    description: "Absences et jours off",
  },
];

export const PRIORITY_ORDER: Record<TaskPriority, number> = {
  high: 0,
  medium: 1,
  low: 2,
};
