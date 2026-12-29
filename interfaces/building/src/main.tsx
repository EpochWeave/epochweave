import { runInterface } from '@ew/ui/interface-kit';
import './styles.css';
import manifest from './manifest';
import { Building } from './building';

runInterface(manifest, Building);
